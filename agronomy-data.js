(function () {
  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
  const SOIL_URL = "https://rest.isric.org/soilgrids/v2.0/properties/query";
  const CLIMATE_YEARS = [2021, 2022, 2023, 2024, 2025];
  const DRONE_MODELS = Object.freeze({
    dji_t50: Object.freeze({
      code: "dji_t50",
      name: "DJI Agras T50",
      liquidTankLiters: 40,
      maxFlowLpm: 16,
      maxFlowDescription: "16 L/dk (4 nozul: 24 L/dk)",
      solidTankKg: 50,
      solidHopperLiters: 75,
      sprayWidthMeters: 10,
      sprayWidthRange: "4–11 m",
      spreadWidthMeters: 8,
      capacityDecaresPerHour: 180,
      radar: "360° Çift Faz Dizili Radar + Binoküler Görüş"
    }),
    dji_t40: Object.freeze({
      code: "dji_t40",
      name: "DJI Agras T40",
      liquidTankLiters: 40,
      maxFlowLpm: 12,
      maxFlowDescription: "12 L/dk",
      solidTankKg: 50,
      solidHopperLiters: 70,
      sprayWidthMeters: 10,
      sprayWidthRange: "4–11 m",
      spreadWidthMeters: 7,
      capacityDecaresPerHour: 160,
      radar: "Aktif Faz Dizili Çok Yönlü Radar"
    }),
    dji_t25: Object.freeze({
      code: "dji_t25",
      name: "DJI Agras T25",
      liquidTankLiters: 20,
      maxFlowLpm: 16,
      maxFlowDescription: "16 L/dk (4 nozul: 24 L/dk)",
      solidTankKg: 25,
      solidHopperLiters: 35,
      sprayWidthMeters: 6,
      sprayWidthRange: "4–7 m",
      spreadWidthMeters: 6.5,
      capacityDecaresPerHour: 115,
      radar: "360° Çok Yönlü Radar (Kompakt/Engebeli Arazi)"
    }),
    xag_p100_pro: Object.freeze({
      code: "xag_p100_pro",
      name: "XAG P100 Pro",
      liquidTankLiters: 50,
      maxFlowLpm: 22,
      maxFlowDescription: "22 L/dk (RevoSpray 3)",
      solidTankKg: 50,
      solidHopperLiters: 80,
      sprayWidthMeters: 8,
      sprayWidthRange: "5–10 m",
      spreadWidthMeters: 5,
      capacityDecaresPerHour: 200,
      radar: "4D Görüntüleme Radarı + Arazi Takip Radarı"
    })
  });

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

  function isCoordinatePosition(value) {
    return Array.isArray(value)
      && value.length >= 2
      && Number.isFinite(value[0])
      && Number.isFinite(value[1]);
  }

  function normalizeKmlPolygons(input) {
    if (input?.type === "Feature") {
      return normalizeKmlPolygons(input.geometry);
    }
    if (input?.type === "FeatureCollection") {
      return input.features.flatMap(normalizeKmlPolygons);
    }
    if (input?.type === "Polygon") return [input.coordinates];
    if (input?.type === "MultiPolygon") return input.coordinates;

    if (!Array.isArray(input) || input.length === 0) {
      throw new Error("A GeoJSON Polygon or coordinate ring is required.");
    }
    if (isCoordinatePosition(input[0])) return [[input]];
    if (Array.isArray(input[0]) && isCoordinatePosition(input[0][0])) return [input];
    if (Array.isArray(input[0])
      && Array.isArray(input[0][0])
      && isCoordinatePosition(input[0][0][0])) {
      return input;
    }
    throw new Error("Coordinates must describe a Polygon or MultiPolygon.");
  }

  function normalizeKmlRing(ring) {
    if (!Array.isArray(ring)) {
      throw new Error("A polygon boundary ring is missing.");
    }
    const coordinates = ring.map(position => {
      if (!isCoordinatePosition(position)
        || position[0] < -180 || position[0] > 180
        || position[1] < -90 || position[1] > 90) {
        throw new Error("The polygon contains invalid longitude/latitude coordinates.");
      }
      return [position[0], position[1]];
    });
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    if (!first) throw new Error("A polygon boundary ring is empty.");
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coordinates.push([...first]);
    }
    if (coordinates.length < 4) {
      throw new Error("A polygon boundary needs at least three distinct points.");
    }
    return coordinates;
  }

  function xmlEscape(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function buildDroneKml(polygonCoords, metadata = {}) {
    metadata = metadata && typeof metadata === "object" ? metadata : {};
    const model = DRONE_MODELS[metadata.modelKey || "dji_t50"];
    if (!model) {
      throw new Error(`Unknown drone model: ${metadata.modelKey}`);
    }
    const polygons = normalizeKmlPolygons(polygonCoords)
      .map(rings => {
        if (!Array.isArray(rings) || rings.length === 0) {
          throw new Error("A polygon must include an outer boundary.");
        }
        return rings.map(normalizeKmlRing);
      });
    const area = measureParcel({
      type: "MultiPolygon",
      coordinates: polygons
    });
    const areaDecares = Number.isFinite(metadata.areaDecares) && metadata.areaDecares > 0
      ? metadata.areaDecares
      : area.areaDecares;
    const fieldName = String(metadata.fieldName || metadata.name || "").trim() || "Koordinat";
    const cadastral = normalizeCadastralProperties(
      metadata.cadastral || metadata.properties || metadata
    );
    const cadastralParts = [
      cadastral.il,
      cadastral.ilce,
      cadastral.mahalle,
      cadastral.ada_no ? `Ada ${cadastral.ada_no}` : "",
      cadastral.parsel_no ? `Parsel ${cadastral.parsel_no}` : ""
    ].filter(Boolean);
    const cadastralLabel = cadastralParts.join(" / ");
    const description = [
      `Model: ${model.name}`,
      `Alan: ${areaDecares.toFixed(2)} dekar`,
      metadata.doseDescription ? `Doz: ${metadata.doseDescription}` : "",
      Number.isFinite(metadata.sortieCount) ? `Gerekli tank/sorti: ${metadata.sortieCount}` : "",
      cadastralLabel ? `Kadastro: ${cadastralLabel}` : ""
    ].filter(Boolean).join("\n");
    const kmlPolygon = rings => {
      const boundary = (ring, tag) => `
        <${tag}>
          <LinearRing>
            <coordinates>${ring.map(([longitude, latitude]) =>
              `${longitude.toFixed(8)},${latitude.toFixed(8)},0`
            ).join(" ")}</coordinates>
          </LinearRing>
        </${tag}>`;
      return `<Polygon>
        <tessellate>1</tessellate>
        <altitudeMode>clampToGround</altitudeMode>
        ${boundary(rings[0], "outerBoundaryIs")}
        ${rings.slice(1).map(ring => boundary(ring, "innerBoundaryIs")).join("")}
      </Polygon>`;
    };
    const extendedData = [
      ["field_name", fieldName],
      ["area_decares", areaDecares.toFixed(2)],
      ["cadastral", cadastralLabel]
    ].filter(([, value]) => value).map(([name, value]) =>
      `<Data name="${xmlEscape(name)}"><value>${xmlEscape(value)}</value></Data>`
    ).join("");
    const geometry = polygons.length === 1
      ? kmlPolygon(polygons[0])
      : `<MultiGeometry>${polygons.map(kmlPolygon).join("")}</MultiGeometry>`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${xmlEscape(fieldName)}</name>
    <Placemark>
      <name>${xmlEscape(fieldName)}</name>
      <description>${xmlEscape(description)}</description>
      <ExtendedData>${extendedData}</ExtendedData>
      ${geometry}
    </Placemark>
  </Document>
</kml>`;
  }

  function buildDjiAgrasKml(polygonCoords, metadata = {}) {
    return buildDroneKml(polygonCoords, { ...metadata, modelKey: "dji_t50" });
  }

  function downloadDroneKml(polygonCoords, metadata = {}) {
    metadata = metadata && typeof metadata === "object" ? metadata : {};
    const model = DRONE_MODELS[metadata.modelKey || "dji_t50"];
    if (!model) {
      throw new Error(`Unknown drone model: ${metadata.modelKey}`);
    }
    const kml = buildDroneKml(polygonCoords, metadata);
    const fieldName = String(metadata.fieldName || metadata.name || "").trim();
    const coordinateName = Number.isFinite(metadata.latitude)
      && Number.isFinite(metadata.longitude)
      ? `Koordinat_${metadata.latitude.toFixed(5)}_${metadata.longitude.toFixed(5)}`
      : "Koordinat";
    const filenamePart = (fieldName || coordinateName)
      .normalize("NFKC")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
      .replace(/\s+/g, "_")
      .replace(/[. ]+$/g, "")
      .slice(0, 80) || coordinateName;
    const filename = `MECMua_${model.code}_${filenamePart}.kml`;
    const blob = new Blob([kml], {
      type: "application/vnd.google-earth.kml+xml;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  function downloadDjiAgrasKml(polygonCoords, metadata = {}) {
    return downloadDroneKml(polygonCoords, { ...metadata, modelKey: "dji_t50" });
  }

  function calculateDroneOperation(modelKey, areaDecares, mode, dose) {
    const model = DRONE_MODELS[modelKey];
    if (!model) {
      throw new RangeError(`Unknown drone model: ${modelKey}`);
    }
    if (!Number.isFinite(areaDecares) || areaDecares <= 0) {
      throw new RangeError("Area must be a positive number of decares.");
    }
    if (mode !== "liquid" && mode !== "solid") {
      throw new RangeError("Operation mode must be liquid or solid.");
    }
    if (!Number.isFinite(dose) || dose <= 0) {
      throw new RangeError("Dose must be a positive number.");
    }

    const liquid = mode === "liquid";
    const totalAmount = areaDecares * dose;
    const tankCapacity = liquid ? model.liquidTankLiters : model.solidTankKg;
    const capacityDecaresPerHour = model.capacityDecaresPerHour;
    const applicationWidthMeters = liquid ? model.sprayWidthMeters : model.spreadWidthMeters;

    return {
      modelKey,
      modelName: model.name,
      areaDecares,
      mode,
      dose,
      totalLiters: liquid ? totalAmount : null,
      totalKilograms: liquid ? null : totalAmount,
      tankCapacity,
      tankUnit: liquid ? "L" : "kg",
      tankCount: Math.ceil(totalAmount / tankCapacity),
      capacityDecaresPerHour,
      flightMinutes: (areaDecares / capacityDecaresPerHour) * 60,
      applicationWidthMeters,
      sprayWidthMeters: liquid ? model.sprayWidthMeters : null,
      sprayWidthRange: liquid ? model.sprayWidthRange : null,
      spreadWidthMeters: liquid ? null : model.spreadWidthMeters,
      maxFlowLpm: model.maxFlowLpm,
      maxFlowDescription: model.maxFlowDescription,
      radar: model.radar,
      sprayHeightMinMeters: liquid ? 2.5 : null,
      sprayHeightMaxMeters: liquid ? 3.5 : null,
      hopperCapacityLiters: liquid ? null : model.solidHopperLiters
    };
  }

  function calculateAgrasT50Operation(areaDecares, mode, dose) {
    return calculateDroneOperation("dji_t50", areaDecares, mode, dose);
  }

  function normalizeCadastralProperties(properties = {}) {
    const aliases = {
      il: ["il", "iladi", "province", "city"],
      ilce: ["ilce", "ilceadi", "district", "county"],
      mahalle: ["mahalle", "mahalleadi", "mahallekoy", "mahallekoyadi", "koy", "koyadi", "neighborhood", "village"],
      ada_no: ["adano", "ada", "block", "blockno"],
      parsel_no: ["parselno", "parsel", "parcel", "parcelno"]
    };
    const normalizedKey = key => String(key)
      .toLocaleLowerCase("tr-TR")
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");
    const result = { ...properties };

    Object.entries(aliases).forEach(([canonical, names]) => {
      const entries = Object.entries(properties);
      const match = entries.find(([key, value]) =>
        names.includes(normalizedKey(key)) && value !== null && value !== undefined
      );
      entries.forEach(([key]) => {
        const normalized = normalizedKey(key);
        if (names.includes(normalized) && normalized !== canonical) delete result[key];
      });
      if (match) result[canonical] = String(match[1]).trim();
    });

    return result;
  }

  function normalizeParcelFeature(input) {
    let feature;
    if (input?.type === "Feature") {
      feature = input;
    } else if (input?.type === "FeatureCollection") {
      const features = (Array.isArray(input.features) ? input.features : []).filter(item =>
        item?.type === "Feature" && ["Polygon", "MultiPolygon"].includes(item.geometry?.type)
      );
      if (features.length !== 1) {
        throw new Error("GeoJSON must contain exactly one parcel feature.");
      }
      feature = features[0];
    } else if (["Polygon", "MultiPolygon"].includes(input?.type)) {
      feature = { type: "Feature", properties: {}, geometry: input };
    } else {
      throw new Error("GeoJSON must contain a Polygon or MultiPolygon parcel.");
    }

    if (!["Polygon", "MultiPolygon"].includes(feature.geometry?.type)) {
      throw new Error("GeoJSON must contain a Polygon or MultiPolygon parcel.");
    }

    return {
      ...feature,
      properties: {
        ...normalizeCadastralProperties(
          feature.properties && typeof feature.properties === "object"
            && !Array.isArray(feature.properties)
            ? feature.properties
            : {}
        ),
        tkgm_source: true
      }
    };
  }

  function closeLinearRing(ring) {
    if (!Array.isArray(ring) || ring.length < 3) {
      throw new Error("KML parcel boundary must contain at least three coordinates.");
    }
    const coordinates = ring.map(point => {
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
        throw new Error("KML parcel boundary contains invalid coordinates.");
      }
      return [point[0], point[1]];
    });
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) coordinates.push([...first]);
    if (coordinates.length < 4) {
      throw new Error("KML parcel boundary must contain at least three distinct coordinates.");
    }
    return coordinates;
  }

  function parseKmlCoordinates(value) {
    const points = String(value || "").trim().split(/\s+/).filter(Boolean).map(tuple => {
      const [longitude, latitude] = tuple.split(",").map(Number);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
        throw new Error("KML contains an invalid coordinate tuple.");
      }
      return [longitude, latitude];
    });
    return closeLinearRing(points);
  }

  function elementName(element) {
    return (element.localName || element.nodeName || "").split(":").pop().toLowerCase();
  }

  function descendantsByName(parent, name) {
    return Array.from(parent.getElementsByTagName("*"))
      .filter(element => elementName(element) === name.toLowerCase());
  }

  function readKmlProperties(placemark) {
    const properties = {};
    descendantsByName(placemark, "name").slice(0, 1).forEach(element => {
      properties.name = element.textContent.trim();
    });
    descendantsByName(placemark, "data").forEach(element => {
      const name = element.getAttribute("name");
      const value = descendantsByName(element, "value")[0]?.textContent.trim();
      if (name && value) properties[name] = value;
    });
    descendantsByName(placemark, "simpledata").forEach(element => {
      const name = element.getAttribute("name");
      const value = element.textContent.trim();
      if (name && value) properties[name] = value;
    });
    return normalizeCadastralProperties(properties);
  }

  function parseKmlParcel(text) {
    if (typeof DOMParser !== "function") {
      throw new Error("This browser does not support KML file parsing.");
    }
    const document = new DOMParser().parseFromString(text, "application/xml");
    if (elementName(document.documentElement) === "parsererror"
      || descendantsByName(document, "parsererror").length) {
      throw new Error("KML file is not valid XML.");
    }

    const placemarks = descendantsByName(document, "placemark");
    const parcelPlacemarks = placemarks.map(placemark => ({
      placemark,
      polygons: descendantsByName(placemark, "polygon")
    })).filter(item => item.polygons.length);
    if (parcelPlacemarks.length !== 1) {
      throw new Error("KML must contain exactly one parcel Placemark.");
    }

    const { placemark, polygons } = parcelPlacemarks[0];
    const polygonCoordinates = polygons.map(polygon => {
      const rings = [];
      const outerBoundaries = descendantsByName(polygon, "outerboundaryis");
      const innerBoundaries = descendantsByName(polygon, "innerboundaryis");
      const outerRing = outerBoundaries
        .flatMap(boundary => descendantsByName(boundary, "coordinates"))[0];
      if (outerRing) rings.push(parseKmlCoordinates(outerRing.textContent));
      innerBoundaries.forEach(boundary => {
        descendantsByName(boundary, "coordinates").forEach(element => {
          rings.push(parseKmlCoordinates(element.textContent));
        });
      });
      if (!rings.length) {
        const fallback = descendantsByName(polygon, "coordinates")[0];
        if (fallback) rings.push(parseKmlCoordinates(fallback.textContent));
      }
      if (!rings.length) throw new Error("KML polygon has no outer boundary coordinates.");
      return rings;
    });

    const properties = {
      ...readKmlProperties(placemark),
      tkgm_source: true
    };
    return {
      type: "Feature",
      properties,
      geometry: polygonCoordinates.length === 1
        ? { type: "Polygon", coordinates: polygonCoordinates[0] }
        : { type: "MultiPolygon", coordinates: polygonCoordinates }
    };
  }

  function parseParcelFile(text, fileName) {
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("The selected parcel file is empty.");
    }
    const contents = text.replace(/^\uFEFF/, "").trim();
    const extension = String(fileName || "").split(".").pop().toLowerCase();
    if (extension === "kml") return parseKmlParcel(contents);
    if (extension !== "json" && extension !== "geojson") {
      throw new Error("Select a .geojson, .json, or .kml file.");
    }

    let parsed;
    try {
      parsed = JSON.parse(contents);
    } catch (error) {
      throw new Error("GeoJSON file is not valid JSON.", { cause: error });
    }
    return normalizeParcelFeature(parsed);
  }

  function pixelDistanceToSegmentSquared(point, start, end) {
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    if (dx === 0 && dy === 0) {
      return (point[0] - start[0]) ** 2 + (point[1] - start[1]) ** 2;
    }
    const ratio = clamp(
      ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy),
      0,
      1
    );
    const nearestX = start[0] + ratio * dx;
    const nearestY = start[1] + ratio * dy;
    return (point[0] - nearestX) ** 2 + (point[1] - nearestY) ** 2;
  }

  function simplifyOpenPath(points, tolerance) {
    if (points.length <= 2) return points.slice();
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    const toleranceSquared = tolerance * tolerance;

    while (stack.length) {
      const [startIndex, endIndex] = stack.pop();
      let farthestDistance = toleranceSquared;
      let farthestIndex = -1;
      for (let index = startIndex + 1; index < endIndex; index++) {
        const distance = pixelDistanceToSegmentSquared(
          points[index],
          points[startIndex],
          points[endIndex]
        );
        if (distance > farthestDistance) {
          farthestDistance = distance;
          farthestIndex = index;
        }
      }
      if (farthestIndex !== -1) {
        keep[farthestIndex] = 1;
        stack.push([startIndex, farthestIndex], [farthestIndex, endIndex]);
      }
    }

    return points.filter((_, index) => keep[index]);
  }

  function simplifyClosedPath(points, tolerance) {
    if (points.length <= 3) return points.slice();
    const closed = [...points, points[0]];
    let splitIndex = 1;
    let farthestDistance = 0;
    for (let index = 1; index < points.length; index++) {
      const dx = points[index][0] - points[0][0];
      const dy = points[index][1] - points[0][1];
      const distance = dx * dx + dy * dy;
      if (distance > farthestDistance) {
        farthestDistance = distance;
        splitIndex = index;
      }
    }

    const first = simplifyOpenPath(closed.slice(0, splitIndex + 1), tolerance);
    const second = simplifyOpenPath(closed.slice(splitIndex), tolerance);
    return [...first, ...second.slice(1, -1)];
  }

  function polygonPixelArea(points) {
    return Math.abs(points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length];
      return sum + point[0] * next[1] - next[0] * point[1];
    }, 0) / 2);
  }

  function addVerticesToMinimum(points, minimumVertices) {
    const result = points.slice();
    while (result.length < minimumVertices) {
      let longestIndex = 0;
      let longestDistance = -1;
      for (let index = 0; index < result.length; index++) {
        const start = result[index];
        const end = result[(index + 1) % result.length];
        const distance = (end[0] - start[0]) ** 2 + (end[1] - start[1]) ** 2;
        if (distance > longestDistance) {
          longestDistance = distance;
          longestIndex = index;
        }
      }
      const start = result[longestIndex];
      const end = result[(longestIndex + 1) % result.length];
      result.splice(longestIndex + 1, 0, [
        (start[0] + end[0]) / 2,
        (start[1] + end[1]) / 2
      ]);
    }
    return result;
  }

  function traceLargestMaskBoundary(mask, width, height, maximumEdges) {
    const edges = [];
    const gridWidth = width + 1;
    const addEdge = (startX, startY, endX, endY, direction) => {
      if (edges.length >= maximumEdges) return false;
      edges.push({
        start: startY * gridWidth + startX,
        end: endY * gridWidth + endX,
        direction,
        visited: false
      });
      return true;
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (!mask[index]) continue;
        if (y === 0 || !mask[index - width]) {
          if (!addEdge(x, y, x + 1, y, 0)) return null;
        }
        if (x === width - 1 || !mask[index + 1]) {
          if (!addEdge(x + 1, y, x + 1, y + 1, 1)) return null;
        }
        if (y === height - 1 || !mask[index + width]) {
          if (!addEdge(x + 1, y + 1, x, y + 1, 2)) return null;
        }
        if (x === 0 || !mask[index - 1]) {
          if (!addEdge(x, y + 1, x, y, 3)) return null;
        }
      }
    }

    const outgoing = new Map();
    edges.forEach((edge, index) => {
      const candidates = outgoing.get(edge.start) || [];
      candidates.push(index);
      outgoing.set(edge.start, candidates);
    });

    const loops = [];
    for (let edgeIndex = 0; edgeIndex < edges.length; edgeIndex++) {
      if (edges[edgeIndex].visited) continue;
      const firstEdge = edges[edgeIndex];
      const startVertex = firstEdge.start;
      const loop = [];
      let currentIndex = edgeIndex;

      for (let step = 0; step <= edges.length; step++) {
        const edge = edges[currentIndex];
        if (!edge || edge.visited) break;
        edge.visited = true;
        loop.push([edge.start % gridWidth, Math.floor(edge.start / gridWidth)]);
        if (edge.end === startVertex) break;

        const options = (outgoing.get(edge.end) || []).filter(index => !edges[index].visited);
        if (!options.length) break;
        options.sort((first, second) => {
          const turnRank = candidateIndex => {
            const turn = (edges[candidateIndex].direction - edge.direction + 4) % 4;
            return turn === 1 ? 0 : turn === 0 ? 1 : turn === 3 ? 2 : 3;
          };
          return turnRank(first) - turnRank(second);
        });
        currentIndex = options[0];
      }

      if (loop.length >= 4 && edges[currentIndex]?.end === startVertex) {
        loops.push(loop);
      }
    }

    return loops.sort((first, second) => polygonPixelArea(second) - polygonPixelArea(first))[0] || null;
  }

  function detectSatelliteRegion(imageData, seedX, seedY, options = {}) {
    const { width, height, data } = imageData || {};
    if (!Number.isInteger(width) || !Number.isInteger(height)
      || width <= 0 || height <= 0 || !data || data.length < width * height * 4
      || !Number.isFinite(seedX) || !Number.isFinite(seedY)) {
      return { ok: false, reason: "invalid-image" };
    }

    const maxPixels = Math.max(100, Math.floor(options.maxPixels || 45000));
    const maxRadius = Math.max(20, Math.floor(options.maxRadius || 180));
    const minPixels = Math.max(20, Math.floor(options.minPixels || 120));
    const tolerance = Math.max(1, Number(options.tolerance) || 32);
    const minimumVertices = Math.max(3, Math.floor(options.minimumVertices || 8));
    const maximumVertices = Math.max(minimumVertices, Math.floor(options.maximumVertices || 20));
    const seedXInt = Math.floor(seedX);
    const seedYInt = Math.floor(seedY);
    if (seedXInt < 0 || seedYInt < 0 || seedXInt >= width || seedYInt >= height) {
      return { ok: false, reason: "seed-outside-image" };
    }

    const averagedColorAt = (x, y) => {
      const color = [0, 0, 0];
      let samples = 0;
      for (let sampleY = Math.max(0, y - 1); sampleY <= Math.min(height - 1, y + 1); sampleY++) {
        for (let sampleX = Math.max(0, x - 1); sampleX <= Math.min(width - 1, x + 1); sampleX++) {
          const index = (sampleY * width + sampleX) * 4;
          if (data[index + 3] < 128) continue;
          color[0] += data[index];
          color[1] += data[index + 1];
          color[2] += data[index + 2];
          samples++;
        }
      }
      return samples
        ? color.map(value => value / samples)
        : null;
    };
    const colorDistanceWithinTolerance = (x, y, color) => {
      const candidate = averagedColorAt(x, y);
      if (!candidate) return false;
      const red = candidate[0] - color[0];
      const green = candidate[1] - color[1];
      const blue = candidate[2] - color[2];
      return red * red + green * green + blue * blue <= tolerance * tolerance;
    };

    const seedColor = averagedColorAt(seedXInt, seedYInt);
    if (!seedColor) return { ok: false, reason: "transparent-seed" };

    const totalPixels = width * height;
    const queueCapacity = Math.min(totalPixels, maxPixels * 5);
    const queue = new Int32Array(queueCapacity);
    const visited = new Uint8Array(totalPixels);
    const mask = new Uint8Array(totalPixels);
    const radiusSquared = maxRadius * maxRadius;
    const enqueue = (x, y, state) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const index = y * width + x;
      if (visited[index]) return;
      visited[index] = 1;
      if (!colorDistanceWithinTolerance(x, y, seedColor)) return;
      const distanceSquared = (x - seedXInt) ** 2 + (y - seedYInt) ** 2;
      if (distanceSquared > radiusSquared) {
        state.radiusExceeded = true;
        return;
      }
      if (state.count >= maxPixels || state.tail >= queue.length) {
        state.limitExceeded = true;
        return;
      }
      mask[index] = 1;
      state.count++;
      queue[state.tail++] = index;
    };

    const state = { head: 0, tail: 0, count: 0, radiusExceeded: false, limitExceeded: false };
    enqueue(seedXInt, seedYInt, state);
    while (state.head < state.tail && !state.limitExceeded) {
      const index = queue[state.head++];
      const x = index % width;
      const y = Math.floor(index / width);
      enqueue(x, y - 1, state);
      enqueue(x + 1, y, state);
      enqueue(x, y + 1, state);
      enqueue(x - 1, y, state);
    }

    if (state.limitExceeded || state.radiusExceeded) return { ok: false, reason: "region-too-large" };
    if (state.count < minPixels) return { ok: false, reason: "region-too-small", pixelCount: state.count };

    const boundary = traceLargestMaskBoundary(mask, width, height, 12000);
    if (!boundary || boundary.length < 4) return { ok: false, reason: "boundary-too-complex" };

    let simplified = simplifyClosedPath(boundary, 0.75);
    if (simplified.length > maximumVertices) {
      let low = 0.75;
      let high = 24;
      for (let attempt = 0; attempt < 12; attempt++) {
        const middle = (low + high) / 2;
        const candidate = simplifyClosedPath(boundary, middle);
        if (candidate.length > maximumVertices) low = middle;
        else {
          high = middle;
          simplified = candidate;
        }
      }
    }
    if (simplified.length > maximumVertices || simplified.length < 3) {
      return { ok: false, reason: "boundary-too-complex", pixelCount: state.count };
    }
    simplified = addVerticesToMinimum(simplified, minimumVertices);

    return {
      ok: true,
      points: simplified,
      pixelCount: state.count,
      boundaryPixelCount: boundary.length,
      seedColor: seedColor.map(value => Math.round(value))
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

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error("Could not read the selected image."));
      reader.onload = () => {
        const result = String(reader.result || "");
        const separator = result.indexOf(",");
        if (separator < 0) {
          reject(new Error("Could not encode the selected image."));
          return;
        }
        resolve(result.slice(separator + 1));
      };
      reader.readAsDataURL(blob);
    });
  }

  async function encodeImageForGemini(blob) {
    if (!(blob instanceof Blob) || !blob.type.startsWith("image/")) {
      throw new Error("Select or capture an image before running the AI analysis.");
    }

    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(blob);
      try {
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare the image for analysis.");
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const optimizedBlob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            result => result ? resolve(result) : reject(new Error("Could not compress the image for analysis.")),
            "image/jpeg",
            0.82
          );
        });
        return {
          imageBase64: await blobToBase64(optimizedBlob),
          mimeType: "image/jpeg"
        };
      } finally {
        bitmap.close();
      }
    }

    if (blob.size > 6 * 1024 * 1024) {
      throw new Error("This browser cannot optimize images larger than 6 MB for AI analysis.");
    }
    return { imageBase64: await blobToBase64(blob), mimeType: blob.type };
  }

  async function analyzeWithGemini(session, payload) {
    if (!session?.access_token) {
      throw new Error("Sign in to use Gemini field analysis.");
    }
    const config = window.MECMuaAuth?.getGeminiFunctionConfig?.();
    if (!config?.url || !config?.apikey) {
      throw new Error("Gemini Edge Function configuration is unavailable.");
    }

    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: config.apikey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    let result;
    try {
      result = await response.json();
    } catch (error) {
      throw new Error("Gemini analysis returned an unreadable response.", { cause: error });
    }
    if (!response.ok) {
      throw new Error(result?.error || `Gemini analysis failed (${response.status}).`);
    }
    if (typeof result?.text !== "string" || !result.text.trim()) {
      throw new Error("Gemini analysis returned no text.");
    }
    if (result.finishReason === "MAX_TOKENS") {
      console.warn("Gemini response reached maxOutputTokens; response may be incomplete.");
    }
    return result.text.trim();
  }

  window.MECMuaAgriData = Object.freeze({
    DRONE_MODELS,
    fetchForecast,
    fetchHistoricalClimate,
    fetchSoil,
    estimateNdvi,
    measureParcel,
    buildDroneKml,
    buildDjiAgrasKml,
    downloadDroneKml,
    downloadDjiAgrasKml,
    calculateDroneOperation,
    calculateAgrasT50Operation,
    parseParcelFile,
    normalizeCadastralProperties,
    detectSatelliteRegion,
    validateCamera,
    createWatermarkedImage,
    encodeImageForGemini,
    analyzeWithGemini
  });
})();
