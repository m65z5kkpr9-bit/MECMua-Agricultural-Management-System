(function () {
  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
  const SOIL_URL = "https://rest.isric.org/soilgrids/v2.0/properties/query";
  const CLIMATE_YEARS = [2021, 2022, 2023, 2024, 2025];

  async function requestJson(url, source, timeoutMs) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      const reason = error.name === "AbortError"
        ? `request timed out after ${timeoutMs / 1000}s`
        : error.message;
      throw new Error(`${source}: ${reason}`, { cause: error });
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function numberAt(values, index) {
    const value = values && values[index];
    return Number.isFinite(value) ? value : null;
  }

  function buildUrl(base, params) {
    const url = new URL(base);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.append(key, value);
    }
    return url.toString();
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function estimateNdvi(forecast, latitude, longitude, date = new Date()) {
    if (!forecast
      || !Number.isFinite(latitude)
      || !Number.isFinite(longitude)
      || !Number.isFinite(forecast.radiation)
      || !Number.isFinite(forecast.soilMoisturePercent)
      || !Number.isFinite(forecast.evapotranspirationMm)
      || !(date instanceof Date)
      || !Number.isFinite(date.getTime())) {
      return null;
    }

    const localSolarDate = new Date(date.getTime() + longitude * 240000);
    const startOfYear = new Date(localSolarDate.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((localSolarDate - startOfYear) / 86400000);
    const seasonalOffset = (latitude - 40) * 1.5;
    const seasonalPhase = (dayOfYear - (190 + seasonalOffset)) / 365.25;
    const phenology = (Math.cos(2 * Math.PI * seasonalPhase) + 1) / 2;
    const radiation = clamp(forecast.radiation / 650, 0, 1);
    const moisture = clamp((forecast.soilMoisturePercent - 8) / 37, 0, 1);
    const deficitStress = Number.isFinite(forecast.waterBalanceMm)
      ? clamp(-forecast.waterBalanceMm / 8, 0, 1)
      : 0;
    const evapotranspirationStress = clamp((forecast.evapotranspirationMm - 2) / 5, 0, 1);
    const value = clamp(
      0.15 + phenology * 0.35 + radiation * 0.18 + moisture * 0.16
        - deficitStress * 0.08 - evapotranspirationStress * 0.06,
      0.15,
      0.88
    );
    const stress = value < 0.3 ? "severe"
      : value < 0.45 ? "moderate"
        : value < 0.6 ? "watch"
          : "healthy";

    return {
      value: Number(value.toFixed(3)),
      stress,
      source: "weather-phenology-estimate"
    };
  }

  function polygonCoordinates(geojson) {
    if (!geojson || typeof geojson !== "object") {
      throw new Error("Parcel geometry is missing.");
    }
    if (geojson.type === "Feature") {
      return polygonCoordinates(geojson.geometry);
    }
    if (geojson.type === "FeatureCollection") {
      return geojson.features.flatMap(polygonCoordinates);
    }
    if (geojson.type === "Polygon") return [geojson.coordinates];
    if (geojson.type === "MultiPolygon") return geojson.coordinates;
    throw new Error("Parcel geometry must be a GeoJSON Polygon or MultiPolygon.");
  }

  function sphericalRingArea(ring) {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error("Parcel polygon ring is incomplete.");
    }

    const radians = Math.PI / 180;
    let total = 0;
    for (let index = 0; index < ring.length; index++) {
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      if (!Array.isArray(current) || !Array.isArray(next)
        || !Number.isFinite(current[0]) || !Number.isFinite(current[1])
        || !Number.isFinite(next[0]) || !Number.isFinite(next[1])) {
        throw new Error("Parcel polygon contains invalid coordinates.");
      }
      total += (next[0] - current[0]) * radians
        * (2 + Math.sin(current[1] * radians) + Math.sin(next[1] * radians));
    }
    return Math.abs(total * 6371008.8 ** 2 / 2);
  }

  function planarRingCentroid(ring) {
    const points = ring.slice(0, -1);
    let crossSum = 0;
    let longitudeSum = 0;
    let latitudeSum = 0;
    for (let index = 0; index < points.length; index++) {
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const cross = current[0] * next[1] - next[0] * current[1];
      crossSum += cross;
      longitudeSum += (current[0] + next[0]) * cross;
      latitudeSum += (current[1] + next[1]) * cross;
    }
    if (Math.abs(crossSum) < Number.EPSILON) {
      const sum = points.reduce((total, point) => ({
        longitude: total.longitude + point[0],
        latitude: total.latitude + point[1]
      }), { longitude: 0, latitude: 0 });
      return {
        longitude: sum.longitude / points.length,
        latitude: sum.latitude / points.length
      };
    }
    return {
      longitude: longitudeSum / (3 * crossSum),
      latitude: latitudeSum / (3 * crossSum)
    };
  }

  function measureParcel(geojson) {
    const polygons = polygonCoordinates(geojson);
    let areaM2 = 0;
    let weightedLongitude = 0;
    let weightedLatitude = 0;

    polygons.forEach(rings => {
      if (!Array.isArray(rings) || rings.length === 0) {
        throw new Error("Parcel polygon has no outer boundary.");
      }
      let polygonArea = 0;
      let polygonLongitude = 0;
      let polygonLatitude = 0;
      rings.forEach((ring, index) => {
        const area = sphericalRingArea(ring);
        const centroid = planarRingCentroid(ring);
        const weight = index === 0 ? area : -area;
        polygonArea += weight;
        polygonLongitude += centroid.longitude * weight;
        polygonLatitude += centroid.latitude * weight;
      });
      if (!Number.isFinite(polygonArea) || polygonArea <= 0) {
        throw new Error("Parcel polygon has no measurable area.");
      }
      areaM2 += polygonArea;
      weightedLongitude += polygonLongitude;
      weightedLatitude += polygonLatitude;
    });

    if (areaM2 <= 0) throw new Error("Parcel geometry has no measurable area.");
    return {
      areaM2,
      areaDecares: areaM2 / 1000,
      latitude: weightedLatitude / areaM2,
      longitude: weightedLongitude / areaM2
    };
  }

  function validateCamera(camera) {
    if (!camera || typeof camera !== "object") {
      throw new Error("Camera details are required.");
    }
    const name = typeof camera.name === "string" ? camera.name.trim() : "";
    const type = camera.type;
    const rawUrl = typeof camera.url === "string" ? camera.url.trim() : "";
    if (!name || name.length > 100) {
      throw new Error("Camera name must be between 1 and 100 characters.");
    }
    if (type !== "hls" && type !== "mjpeg") {
      throw new Error("Camera type must be HLS or MJPEG.");
    }
    if (!rawUrl || rawUrl.length > 2048) {
      throw new Error("A valid camera stream URL is required.");
    }
    let url;
    try {
      url = new URL(rawUrl);
    } catch (error) {
      throw new Error("Camera URL is invalid.", { cause: error });
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Camera URL must use HTTP or HTTPS.");
    }
    return {
      id: typeof camera.id === "string" && camera.id.trim()
        ? camera.id.trim()
        : `cam_${window.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`,
      name,
      type,
      url: url.toString()
    };
  }

  function createWatermarkedImage(source, metadata = {}) {
    const width = source?.videoWidth || source?.naturalWidth;
    const height = source?.videoHeight || source?.naturalHeight;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return Promise.reject(new Error("No camera image is available yet."));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return Promise.reject(new Error("Could not create an image canvas."));
    context.drawImage(source, 0, 0, width, height);

    const scale = Math.max(1, width / 1000);
    const padding = 14 * scale;
    const fontSize = Math.max(13, 16 * scale);
    const title = String(metadata.fieldName || "MECMua").slice(0, 120);
    const timestamp = new Date(metadata.timestamp || Date.now()).toLocaleString(
      metadata.locale || "tr-TR"
    );
    const latitude = Number(metadata.latitude);
    const longitude = Number(metadata.longitude);
    const coordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
      ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
      : "GPS unavailable";
    const lines = [title, `${timestamp}  •  ${coordinates}`];
    const lineHeight = fontSize * 1.4;
    const stripeHeight = padding * 2 + lines.length * lineHeight;

    context.fillStyle = "rgba(22, 35, 28, 0.78)";
    context.fillRect(0, height - stripeHeight, width, stripeHeight);
    context.font = `600 ${fontSize}px system-ui, sans-serif`;
    context.textBaseline = "top";
    context.fillStyle = "#FFFFFF";
    lines.forEach((line, index) => {
      const maxWidth = width - padding * 2;
      let text = line;
      while (text.length > 1 && context.measureText(text).width > maxWidth) {
        text = `${text.slice(0, -2)}…`;
      }
      context.fillText(text, padding, height - stripeHeight + padding + index * lineHeight);
    });

    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob(blob => {
          if (blob) resolve(blob);
          else reject(new Error("The browser could not encode the image."));
        }, "image/png");
      } catch (error) {
        reject(new Error(
          "The stream blocks snapshots because its server does not allow cross-origin canvas access.",
          { cause: error }
        ));
      }
    });
  }

  async function fetchForecast(latitude, longitude) {
    const payload = await requestJson(buildUrl(FORECAST_URL, {
      latitude,
      longitude,
      current: "temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation",
      daily: "precipitation_sum,et0_fao_evapotranspiration,temperature_2m_max",
      hourly: "soil_moisture_0_to_7cm,wind_speed_10m",
      timezone: "auto",
      wind_speed_unit: "kmh"
    }), "Open-Meteo forecast", 15000);

    const current = payload.current;
    const daily = payload.daily;
    const hourly = payload.hourly;
    if (!current || !daily || !hourly || !Array.isArray(hourly.time)) {
      throw new Error("Open-Meteo forecast: response is missing current, daily, or hourly data");
    }

    const currentTimestamp = Date.parse(current.time);
    const hourIndex = hourly.time.reduce((nearest, time, index) => {
      const timestamp = Date.parse(time);
      return Math.abs(timestamp - currentTimestamp) < Math.abs(Date.parse(hourly.time[nearest]) - currentTimestamp)
        ? index
        : nearest;
    }, 0);
    const precipitationMm = numberAt(daily.precipitation_sum, 0);
    const evapotranspirationMm = numberAt(daily.et0_fao_evapotranspiration, 0);
    const temperatureMax = numberAt(daily.temperature_2m_max, 0);
    const soilMoisture = numberAt(hourly.soil_moisture_0_to_7cm, hourIndex);
    const hourlyWind = numberAt(hourly.wind_speed_10m, hourIndex);
    const windSpeedKmh = Number.isFinite(current.wind_speed_10m)
      ? current.wind_speed_10m
      : hourlyWind;

    return {
      temperature: Number.isFinite(current.temperature_2m) ? current.temperature_2m : null,
      humidity: Number.isFinite(current.relative_humidity_2m) ? current.relative_humidity_2m : null,
      windSpeedKmh,
      radiation: Number.isFinite(current.shortwave_radiation) ? current.shortwave_radiation : null,
      soilMoisturePercent: soilMoisture === null ? null : soilMoisture * 100,
      precipitationMm,
      evapotranspirationMm,
      waterBalanceMm: precipitationMm === null || evapotranspirationMm === null
        ? null
        : precipitationMm - evapotranspirationMm,
      temperatureMax
    };
  }

  async function fetchHistoricalClimate(latitude, longitude) {
    const payload = await requestJson(buildUrl(ARCHIVE_URL, {
      latitude,
      longitude,
      start_date: "2021-01-01",
      end_date: "2026-01-01",
      daily: "temperature_2m_min,precipitation_sum",
      timezone: "auto"
    }), "Open-Meteo ERA5-Land archive", 25000);

    const daily = payload.daily;
    if (!daily || !Array.isArray(daily.time)
      || !Array.isArray(daily.precipitation_sum)
      || !Array.isArray(daily.temperature_2m_min)) {
      throw new Error("Open-Meteo archive: response is missing daily observations");
    }

    const byYear = new Map(CLIMATE_YEARS.map(year => [String(year), {
      precipitationMm: 0,
      precipitationDays: 0,
      frostDays: 0,
      temperatureDays: 0
    }]));

    daily.time.forEach((date, index) => {
      const year = byYear.get(date.slice(0, 4));
      if (!year) return;

      const precipitation = numberAt(daily.precipitation_sum, index);
      if (precipitation !== null) {
        year.precipitationMm += precipitation;
        year.precipitationDays++;
      }

      const minimumTemperature = numberAt(daily.temperature_2m_min, index);
      if (minimumTemperature !== null) {
        year.temperatureDays++;
        if (minimumTemperature <= 0) year.frostDays++;
      }
    });

    const yearly = CLIMATE_YEARS.map(year => {
      const values = byYear.get(String(year));
      if (values.precipitationDays < 350 || values.temperatureDays < 350) {
        throw new Error(`Open-Meteo archive: incomplete daily observations for ${year}`);
      }
      return { year, ...values };
    });

    const precipitationTotal = yearly.reduce((sum, year) => sum + year.precipitationMm, 0);
    const frostDaysTotal = yearly.reduce((sum, year) => sum + year.frostDays, 0);
    return {
      years: yearly,
      annualRainfallMm: precipitationTotal / CLIMATE_YEARS.length,
      frostDaysTotal,
      annualFrostDays: frostDaysTotal / CLIMATE_YEARS.length
    };
  }

  async function fetchSoil(latitude, longitude) {
    const params = new URLSearchParams({ lon: longitude, lat: latitude });
    for (const property of ["phh2o", "nitrogen", "clay", "sand"]) {
      params.append("property", property);
    }
    params.append("depth", "0-5cm");
    params.append("value", "mean");

    const payload = await requestJson(
      `${SOIL_URL}?${params.toString()}`,
      "ISRIC SoilGrids",
      15000
    );
    const properties = payload.properties || payload.features?.[0]?.properties;
    const layers = properties && properties.layers;
    if (!Array.isArray(layers)) {
      throw new Error("ISRIC SoilGrids: response is missing soil layers");
    }

    function measurement(name, fallbackFactor) {
      const layer = layers.find(item => item.name === name);
      const depth = layer?.depths?.find(item => item.label === "0-5cm") || layer?.depths?.[0];
      const mean = depth?.values?.mean;
      if (!Number.isFinite(mean)) return null;

      const factor = Number(layer.unit_measure?.d_factor) || fallbackFactor;
      return mean / factor;
    }

    const soil = {
      ph: measurement("phh2o", 10),
      nitrogenGPerKg: measurement("nitrogen", 100),
      clayPercent: measurement("clay", 10),
      sandPercent: measurement("sand", 10),
      source: "ISRIC SoilGrids"
    };

    if (soil.ph === null) {
      throw new Error("ISRIC SoilGrids: pH value is unavailable");
    }
    return soil;
  }

  window.MECMuaAgriData = Object.freeze({
    fetchForecast,
    fetchHistoricalClimate,
    fetchSoil,
    estimateNdvi,
    measureParcel,
    validateCamera,
    createWatermarkedImage
  });
})();
