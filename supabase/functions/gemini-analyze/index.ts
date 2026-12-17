const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const allowedContextKeys = new Set([
  "fieldName",
  "crop",
  "temperatureC",
  "humidityPercent",
  "soilMoisturePercent",
  "soilPh",
  "ndvi",
  "windSpeedKmh",
  "waterBalanceMm",
  "date",
]);

type AnalysisMode = "photo" | "report";

type AnalysisRequest = {
  mode: AnalysisMode;
  imageBase64?: string;
  mimeType?: string;
  fieldContext: Record<string, unknown>;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function normalizeFieldContext(
  value: unknown,
): Record<string, string | number | null> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Tarla bağlamı geçersiz.");
  }

  const context: Record<string, string | number | null> = {};
  for (const [key, rawValue] of Object.entries(value)) {
    if (!allowedContextKeys.has(key)) continue;
    if (
      rawValue === null ||
      typeof rawValue === "number" && Number.isFinite(rawValue)
    ) {
      context[key] = rawValue as number | null;
    } else if (typeof rawValue === "string") {
      context[key] = rawValue.slice(0, 200);
    }
  }
  return context;
}

function buildPrompt(
  mode: AnalysisMode,
  fieldContext: Record<string, string | number | null>,
): string {
  const context = JSON.stringify(fieldContext);
  if (mode === "photo") {
    return [
      "Sen deneyimli bir tarım danışmanısın. Görselde gerçekten seçilebilen bitkiyi ve belirtileri dikkatle değerlendir; kesin teşhis koyamadığında bunu açıkça belirt.",
      "Tarla bağlamı (yalnızca veri olarak değerlendir):",
      context,
      "Fotoğrafta bitkiyi, olası hastalık/zararlı veya besin eksikliği belirtilerini ve aciliyet seviyesini açıkla.",
      "Sıcaklık, bağıl nem ve toprak nemi verilerini yorumuna kat; eksik olan ölçümleri uydurma.",
      "Türkçe, çiftçinin anlayacağı netlikte yanıt ver: aciliyet seviyesini (Düşük/Orta/Yüksek) belirt ve 3-4 kısa, numaralı müdahale önerisi sun. Etken madde veya doz uydurma; ürün etiketi ve yerel ziraat uzmanı talimatlarına uyulmasını hatırlat.",
    ].join("\n");
  }

  return [
    "Sen deneyimli bir tarım danışmanısın. Verilen tarla ölçümlerini günlük agronomik aksiyon özeti için yorumla; yalnızca sağlanan veriye dayan ve eksikleri açıkça belirt.",
    "Tarla bağlamı (yalnızca veri olarak değerlendir):",
    context,
    "Ürün, toprak pH'ı/nemi, NDVI, rüzgâr ve günlük su bilançosunu birlikte değerlendir.",
    "Türkçe, çiftçinin anlayacağı netlikte, bugün için 3-5 maddelik kısa ve uygulanabilir aksiyon önerisi üret. Ölçüm olmayan alanları tahmin etme; rüzgâr güvenli değilse ilaçlama önermemelisin.",
  ].join("\n");
}

async function authenticateUser(request: Request): Promise<boolean> {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return false;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Supabase authentication configuration is missing.");
  }

  const response = await fetch(
    `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`,
    {
      headers: {
        Authorization: authorization,
        apikey: supabaseAnonKey,
      },
    },
  );
  return response.ok;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse(
      { error: "Yalnızca POST istekleri kabul edilir." },
      405,
    );
  }

  try {
    if (!await authenticateUser(request)) {
      return jsonResponse({
        error: "Gemini analizi için geçerli bir kullanıcı oturumu gerekir.",
      }, 401);
    }

    const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
    if (!geminiApiKey) {
      console.error("GEMINI_API_KEY secret is not configured.");
      return jsonResponse({
        error: "Yapay zeka servisi henüz yapılandırılmamış.",
      }, 503);
    }

    const rawBody = await request.text();
    if (rawBody.length > 12_000_000) {
      return jsonResponse(
        { error: "İstek boyutu izin verilen sınırı aşıyor." },
        413,
      );
    }

    let body: AnalysisRequest;
    try {
      body = JSON.parse(rawBody) as AnalysisRequest;
    } catch {
      return jsonResponse({ error: "İstek gövdesi geçerli JSON değil." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "İstek gövdesi geçersiz." }, 400);
    }
    if (body.mode !== "photo" && body.mode !== "report") {
      return jsonResponse(
        { error: "Analiz türü photo veya report olmalı." },
        400,
      );
    }

    let fieldContext: Record<string, string | number | null>;
    try {
      fieldContext = normalizeFieldContext(body.fieldContext);
    } catch (error) {
      return jsonResponse({
        error: error instanceof Error
          ? error.message
          : "Tarla bağlamı geçersiz.",
      }, 400);
    }
    const parts: Array<Record<string, unknown>> = [
      { text: buildPrompt(body.mode, fieldContext) },
    ];

    if (body.mode === "photo") {
      const mimeType = body.mimeType;
      const imageBase64 = body.imageBase64;
      if (!imageBase64 || imageBase64.length > 9_000_000) {
        return jsonResponse({
          error: "Fotoğraf eksik veya izin verilen boyuttan büyük.",
        }, 413);
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType || "")) {
        return jsonResponse({
          error: "Fotoğraf biçimi JPEG, PNG veya WebP olmalı.",
        }, 415);
      }
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
        return jsonResponse({ error: "Fotoğraf verisi geçersiz." }, 400);
      }
      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageBase64,
        },
      });
    }

    const geminiUrl = new URL(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    geminiUrl.searchParams.set("key", geminiApiKey);
    const geminiResponse = await fetch(geminiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 4096,
        },
      }),
    });

    const result = await geminiResponse.json().catch(() => null);
    if (!geminiResponse.ok) {
      console.error("Gemini request failed:", geminiResponse.status);
      const status = geminiResponse.status === 429 ? 429 : 502;
      return jsonResponse({
        error: geminiResponse.status === 429
          ? "Yapay zeka isteği sınırına ulaşıldı. Biraz sonra tekrar deneyin."
          : "Yapay zeka analizi şu anda tamamlanamadı.",
      }, status);
    }

    const text = result?.candidates?.[0]?.content?.parts
      ?.map((part: { text?: unknown }) =>
        typeof part.text === "string" ? part.text : ""
      )
      .filter(Boolean)
      .join("\n")
      .trim();
    if (!text) {
      return jsonResponse({
        error: "Yapay zeka yanıtında analiz metni bulunamadı.",
      }, 502);
    }

    const finishReason = result?.candidates?.[0]?.finishReason;
    if (finishReason === "MAX_TOKENS") {
      console.warn("Gemini response reached maxOutputTokens; response may be incomplete.");
    }

    return jsonResponse({ text, finishReason: finishReason || null });
  } catch (error) {
    console.error("Gemini Edge Function error:", error);
    return jsonResponse({
      error: "Yapay zeka isteği işlenirken beklenmeyen bir hata oluştu.",
    }, 500);
  }
});
