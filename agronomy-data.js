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
    fetchSoil
  });
})();
