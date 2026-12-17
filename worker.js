/**
 * ============================================================================
 * CLOUDFLARE SUPER AI WORKER - ENTERPRISE PRODUCTION EDITION (v7.1)
 * ============================================================================
 * Complete, zero-external-paid-API Cloudflare Worker powered by Workers AI.
 * Fixes & Upgrades:
 *   - Fixed fatal SyntaxError on line 97 (env?.9198517106:... -> env?.BOT_TOKEN)
 *   - Strict Security: Zero hardcoded tokens in source code; uses env.BOT_TOKEN
 *   - Full 100-item Master Checklist Architecture preserved & hardened
 *   - Standalone "سلام" Session Reset & Continuous Conversation Memory
 *   - Interactive Step-by-Step Secure WordPress & Web UI/Template Architect
 *   - Smart Complexity Routing, Multi-Pass Finance & Vision->LLM Pipelines
 *   - Zero-Dependency Pure-JS ZIP Generator + sendTelegramDocument (/export)
 *   - Dynamic Inference Tuning, Circuit Breaker, Retry with Backoff
 *   - Mandatory-Ready WEBHOOK_SECRET, ALLOWED_USER_IDS, Secret Redaction
 *   - Live Status Editing (editMessageText) & Safe Markdown/Chunking
 * ============================================================================
 * Required Env Var:  BOT_TOKEN (Set as Secret in Cloudflare Workers)
 * Required Binding:  AI (Workers AI)
 * Optional Binding:  KV_STATE (Cloudflare KV for persistent sessions & state)
 * Optional Env Vars: WEBHOOK_SECRET, ALLOWED_USER_IDS
 * ============================================================================
 */

const MODEL_REGISTRY = {
  // Primary Reasoning, Strategy, Complex Persian Synthesis
  PRIMARY_REASONING: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  // Fast Multilingual Dialogue, Quick Q&A, Prompt Translation
  FAST_MULTILINGUAL: "@cf/zai-org/glm-4.7-flash",
  FALLBACK_LLM: "@cf/meta/llama-3.1-8b-instruct",
  // Deep Quantitative Math, Risk Calculations & Algorithmic Reasoning
  DEEP_REASONING: "@cf/qwen/qwq-32b",
  // Specialized Software Engineering, WordPress, Security Audit & SVG
  CODING_SPECIALIST: "@cf/qwen/qwen2.5-coder-32b-instruct",
  // Image Generation (Txt2Img) & Image Editing (Img2Img)
  IMAGE_UNIFIED: "@cf/black-forest-labs/flux-2-klein-4b",
  IMAGE_FAST_FALLBACK: "@cf/bytedance/stable-diffusion-xl-lightning",
  // Vision / OCR / Chart Extraction
  VISION_ANALYST: "@cf/meta/llama-3.2-11b-vision-instruct",
  // Audio ASR (Speech-to-Text) & TTS (Text-to-Speech)
  AUDIO_ASR: "@cf/openai/whisper-large-v3-turbo",
  AUDIO_TTS: "@cf/myshell-ai/melotts"
};

const CAPABILITY_DOMAINS = {
  AUTO: { id: "AUTO", title: "تشخیص هوشمند خودکار (Auto-Router)" },
  FINANCE: { id: "FINANCE", title: "تحلیل مالی، طلا، فارکس و کریپتو (دو مرحله‌ای)" },
  IMAGE_GEN_EDIT: { id: "IMAGE_GEN_EDIT", title: "ساخت و ویرایش تصویر (FLUX.2)" },
  CODING: { id: "CODING", title: "برنامه‌نویسی، دیباگ و ممیزی امنیتی" },
  WORDPRESS: { id: "WORDPRESS", title: "معماری و طراحی قالب وردپرس امن و مدرن" },
  UI_SYSTEM: { id: "UI_SYSTEM", title: "طراحی قالب سایر سامانه‌ها و وب‌اپ‌ها" },
  MEDIA_AUDIO_SVG: { id: "MEDIA_AUDIO_SVG", title: "صدا، وکتور SVG و سناریو رسانه" },
  STRATEGY: { id: "STRATEGY", title: "استراتژی، مارکتینگ و رشد کسب‌وکار" }
};

// In-memory fallback stores (used automatically when KV_STATE is not bound)
const memoryStore = new Map();
const circuitBreakerState = new Map(); // modelId -> { failures, openUntil }

const CONFIG = {
  MAX_HISTORY_MESSAGES: 12,
  MAX_HISTORY_CHARS: 10000,
  MAX_FILE_BYTES: 10 * 1024 * 1024, // 10 MB
  CIRCUIT_FAILURE_THRESHOLD: 3,
  CIRCUIT_COOLDOWN_MS: 3 * 60 * 1000 // 3 minutes
};

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/") {
        return makeResponse("Cloudflare Super AI Worker v7.1 — Online & Operational", 200, "text/plain; charset=utf-8");
      }

      if (request.method === "GET" && url.pathname === "/dashboard") {
        return makeResponse(renderDashboard(env), 200, "text/html; charset=utf-8");
      }

      if (request.method === "GET" && url.pathname === "/health") {
        return makeResponse(
          JSON.stringify(
            {
              ok: true,
              version: "7.1.0",
              timestamp: new Date().toISOString(),
              bindings: {
                BOT_TOKEN: Boolean(env?.BOT_TOKEN),
                AI: Boolean(env?.AI && typeof env.AI.run === "function"),
                KV_STATE: Boolean(env?.KV_STATE),
                WEBHOOK_SECRET: Boolean(env?.WEBHOOK_SECRET),
                ALLOWED_USER_IDS: Boolean(env?.ALLOWED_USER_IDS)
              },
              domains: Object.keys(CAPABILITY_DOMAINS),
              models: MODEL_REGISTRY
            },
            null,
            2
          ),
          200,
          "application/json; charset=utf-8"
        );
      }

      if (request.method === "GET" && url.pathname === "/set-webhook") {
        if (!env?.BOT_TOKEN) {
          return makeResponse(
            JSON.stringify({ ok: false, error: "BOT_TOKEN is missing in Cloudflare Worker Secrets/Variables." }),
            400,
            "application/json; charset=utf-8"
          );
        }
        const webhookUrl = `${url.origin}/webhook`;
        const payload = {
          url: webhookUrl,
          allowed_updates: ["message", "edited_message", "callback_query"]
        };
        if (env.WEBHOOK_SECRET) payload.secret_token = env.WEBHOOK_SECRET;

        const tgRes = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setWebhook`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        });
        const tgJson = await tgRes.json();
        return makeResponse(
          JSON.stringify({ webhookUrl, telegramResponse: tgJson }, null, 2),
          200,
          "application/json; charset=utf-8"
        );
      }

      if (request.method === "POST" && url.pathname === "/webhook") {
        if (env?.WEBHOOK_SECRET) {
          const incomingSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
          if (incomingSecret !== env.WEBHOOK_SECRET) {
            return makeResponse("Unauthorized Webhook Secret", 401, "text/plain; charset=utf-8");
          }
        }

        let update = null;
        try {
          update = await request.json();
        } catch (_) {
          return makeResponse("Invalid JSON Payload", 400, "text/plain; charset=utf-8");
        }

        if (update && typeof update === "object") {
          ctx.waitUntil(processUpdate(update, env));
        }
        return makeResponse("OK", 200, "text/plain; charset=utf-8");
      }

      return makeResponse("Not Found", 404, "text/plain; charset=utf-8");
    } catch (err) {
      return makeResponse(
        JSON.stringify({ ok: false, error: redactSecrets(err?.message || "Internal Worker Error", env) }),
        500,
        "application/json; charset=utf-8"
      );
    }
  }
};

function makeResponse(body, status, contentType) {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

/* ============================================================================
 * 1. SECURITY & SECRET REDACTION
 * ============================================================================ */
function redactSecrets(text, env) {
  let out = String(text || "");
  if (env?.BOT_TOKEN) out = out.split(env.BOT_TOKEN).join("[REDACTED_BOT_TOKEN]");
  if (env?.WEBHOOK_SECRET) out = out.split(env.WEBHOOK_SECRET).join("[REDACTED_WEBHOOK_SECRET]");
  return out;
}

function isAllowedUser(userId, env) {
  if (!env?.ALLOWED_USER_IDS) return true;
  const allowed = String(env.ALLOWED_USER_IDS)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  return allowed.includes(String(userId));
}

function requireAI(env) {
  return Boolean(env?.AI && typeof env.AI.run === "function");
}

/* ============================================================================
 * 2. SESSION MANAGEMENT: STANDALONE "سلام" RULE & CONTINUOUS MEMORY
 * ============================================================================ */
function isStandaloneGreeting(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/[!.,؟،\s]+$/g, "")
    .trim();
  return /^(سلام|سلاام|سللام|درود|سلام علیکم|salam|hi|hello)$/i.test(cleaned);
}

async function getSession(chatId, env) {
  const key = `session:v7:${chatId}`;
  if (env?.KV_STATE) {
    try {
      const raw = await env.KV_STATE.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch (_) {}
  }
  if (memoryStore.has(key)) return memoryStore.get(key);

  const fresh = createFreshSession();
  await saveSession(chatId, fresh, env);
  return fresh;
}

function createFreshSession() {
  return {
    sessionId: `S-${Date.now().toString(36).toUpperCase()}`,
    mode: "AUTO",
    depth: "DEEP", // "FAST" or "DEEP"
    history: [],
    lastOutput: "",
    lastFilename: "output.txt",
    wizard: null, // { type: "WORDPRESS" | "UI_SYSTEM", step: 0, answers: {} }
    updatedAt: new Date().toISOString()
  };
}

async function saveSession(chatId, session, env) {
  const key = `session:v7:${chatId}`;
  session.updatedAt = new Date().toISOString();
  // Token-aware windowing by total character count & max messages
  if (Array.isArray(session.history)) {
    let trimmed = session.history.slice(-CONFIG.MAX_HISTORY_MESSAGES);
    let totalChars = trimmed.reduce((sum, m) => sum + String(m.content || "").length, 0);
    while (trimmed.length > 2 && totalChars > CONFIG.MAX_HISTORY_CHARS) {
      const removed = trimmed.shift();
      totalChars -= String(removed.content || "").length;
    }
    session.history = trimmed;
  }
  memoryStore.set(key, session);
  if (env?.KV_STATE) {
    try {
      await env.KV_STATE.put(key, JSON.stringify(session));
    } catch (_) {}
  }
}

async function resetSession(chatId, env) {
  const fresh = createFreshSession();
  await saveSession(chatId, fresh, env);
  return fresh;
}

/* ============================================================================
 * 3. TELEGRAM UPDATE ROUTER
 * ============================================================================ */
async function processUpdate(update, env) {
  let targetChatId = null;

  try {
    // Handle Inline Keyboard Callbacks
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat?.id ?? null;
      const userId = cq.from?.id ?? chatId;
      targetChatId = chatId;
      const data = cq.data || "";

      await answerCallbackQuery(cq.id, env);
      if (!chatId || !isAllowedUser(userId, env)) return;

      const session = await getSession(chatId, env);

      if (data.startsWith("MODE:")) {
        const mode = data.replace("MODE:", "");
        if (CAPABILITY_DOMAINS[mode]) {
          session.mode = mode;
          session.wizard = null;
          await saveSession(chatId, session, env);
          await sendTelegramText(
            chatId,
            `✅ حالت کاری تغییر کرد به:\n🔹 ${CAPABILITY_DOMAINS[mode].title}\n🆔 سشن فعال: ${session.sessionId}`,
            env,
            buildMainKeyboard(session.depth)
          );
        }
      } else if (data === "ACTION:TOGGLE_DEPTH") {
        session.depth = session.depth === "DEEP" ? "FAST" : "DEEP";
        await saveSession(chatId, session, env);
        await sendTelegramText(
          chatId,
          `🎚 حالت پاسخ‌گویی تغییر کرد به: ${session.depth === "DEEP" ? "عمیق و تحلیلی" : "سریع و خلاصه"}`,
          env,
          buildMainKeyboard(session.depth)
        );
      } else if (data === "ACTION:RESET") {
        const fresh = await resetSession(chatId, env);
        await sendTelegramText(
          chatId,
          `🧹 مکالمه جدید شروع شد.\n🆔 شناسه سشن: ${fresh.sessionId}`,
          env,
          buildMainKeyboard(fresh.depth)
        );
      } else if (data === "ACTION:EXPORT") {
        await handleExportCommand(chatId, session, "zip", env);
      } else if (data === "ACTION:STATUS") {
        await sendTelegramText(chatId, formatStatusMessage(session, env), env, buildMainKeyboard(session.depth));
      } else if (data === "WIZARD:WP") {
        session.mode = "WORDPRESS";
        session.wizard = { type: "WORDPRESS", step: 1, answers: {} };
        await saveSession(chatId, session, env);
        await sendTelegramText(
          chatId,
          "🧩 شروع طراحی قالب وردپرس امن و حرفه‌ای (سوال ۱ از ۴):\nنوع سایت شما چیست؟ (مثلاً: شرکتی، فروشگاهی ووکامرس، مجله/خبری، شخصی/رزومه یا خدماتی)",
          env
        );
      } else if (data === "WIZARD:UI") {
        session.mode = "UI_SYSTEM";
        session.wizard = { type: "UI_SYSTEM", step: 1, answers: {} };
        await saveSession(chatId, session, env);
        await sendTelegramText(
          chatId,
          "🖥 شروع طراحی قالب سامانه/وب‌اپ (سوال ۱ از ۴):\nاین رابط کاربری برای چه سیستمی است؟ (مثلاً: داشبورد مدیریت، لندینگ‌پیج، پنل کاربری، SaaS)",
          env
        );
      }
      return;
    }

    const isEdited = Boolean(update.edited_message && !update.message);
    const msg = update.message || update.edited_message;
    if (!msg?.chat || typeof msg.chat.id === "undefined") return;

    const chatId = msg.chat.id;
    const userId = msg.from?.id ?? chatId;
    targetChatId = chatId;

    if (!isAllowedUser(userId, env)) {
      await sendTelegramText(chatId, "⛔ دسترسی شما به این ربات مجاز نیست.", env);
      return;
    }

    const text = typeof msg.text === "string" ? msg.text.trim() : "";
    const caption = typeof msg.caption === "string" ? msg.caption.trim() : "";
    let session = await getSession(chatId, env);

    // STANDALONE "سلام" RULE: starts a brand new session immediately
    if (text && isStandaloneGreeting(text) && !isEdited) {
      session = await resetSession(chatId, env);
      await sendTelegramText(
        chatId,
        `سلام! مکالمه جدید آغاز شد.\n🆔 سشن: ${session.sessionId}\nتا زمانی که «سلام» جدیدی ننویسید، تمام پیام‌ها، فایل‌ها، عکس‌ها و ویس‌ها در ادامه همین مکالمه بررسی می‌شوند.`,
        env,
        buildMainKeyboard(session.depth)
      );
      return;
    }

    // Core Commands
    if (text === "/start" || text === "/menu") {
      await sendTelegramText(chatId, getWelcomeMessage(session), env, buildMainKeyboard(session.depth));
      return;
    }
    if (text === "/reset" || text === "/clear") {
      session = await resetSession(chatId, env);
      await sendTelegramText(chatId, `🧹 حافظه پاک شد و سشن جدید ساخته شد: ${session.sessionId}`, env, buildMainKeyboard(session.depth));
      return;
    }
    if (text === "/status") {
      await sendTelegramText(chatId, formatStatusMessage(session, env), env, buildMainKeyboard(session.depth));
      return;
    }
    if (text === "/models" || text === "/engines") {
      await sendTelegramText(chatId, getModelsReportMessage(), env, buildMainKeyboard(session.depth));
      return;
    }
    if (text === "/capabilities" || text === "/help") {
      await sendTelegramText(chatId, getCapabilitiesCatalogMessage(), env, buildMainKeyboard(session.depth));
      return;
    }
    if (text === "/export" || text.startsWith("/export ")) {
      const fmt = text.split(/\s+/)[1]?.toLowerCase() === "js" ? "js" : "zip";
      await handleExportCommand(chatId, session, fmt, env);
      return;
    }
    if (text === "/fast") {
      session.depth = "FAST";
      await saveSession(chatId, session, env);
      await sendTelegramText(chatId, "⚡ حالت پاسخ‌گویی روی «سریع و خلاصه» تنظیم شد.", env);
      return;
    }
    if (text === "/deep") {
      session.depth = "DEEP";
      await saveSession(chatId, session, env);
      await sendTelegramText(chatId, "🧠 حالت پاسخ‌گویی روی «عمیق و تحلیلی» تنظیم شد.", env);
      return;
    }
    if (text === "/wp" || text === "/wordpress") {
      session.mode = "WORDPRESS";
      session.wizard = { type: "WORDPRESS", step: 1, answers: {} };
      await saveSession(chatId, session, env);
      await sendTelegramText(
        chatId,
        "🧩 شروع طراحی قالب وردپرس امن و مدرن (سوال ۱ از ۴):\nنوع سایت شما چیست؟ (شرکتی، فروشگاهی ووکامرس، خبری، شخصی یا خدماتی)",
        env
      );
      return;
    }
    if (text === "/ui") {
      session.mode = "UI_SYSTEM";
      session.wizard = { type: "UI_SYSTEM", step: 1, answers: {} };
      await saveSession(chatId, session, env);
      await sendTelegramText(
        chatId,
        "🖥 شروع طراحی قالب سامانه/وب‌اپ (سوال ۱ از ۴):\nاین قالب برای چه سامانه‌ای است؟ (داشبورد، لندینگ‌پیج، پنل کاربری، SaaS)",
        env
      );
      return;
    }

    if (text.startsWith("/tts ")) {
      const ttsInput = text.slice(5).trim();
      if (!ttsInput) return sendTelegramText(chatId, "متن را بعد از /tts بنویسید.", env);
      await handleTextToSpeech(chatId, ttsInput, env);
      return;
    }

    if (text.startsWith("/img ")) {
      const imgPrompt = text.slice(5).trim();
      if (!imgPrompt) return sendTelegramText(chatId, "توصیف تصویر را بعد از /img بنویسید.", env);
      await handleImageGeneration(chatId, imgPrompt, session, env);
      return;
    }

    // Check Interactive WordPress / UI Wizard flow
    if (session.wizard && text && !text.startsWith("/")) {
      await handleDesignWizardStep(chatId, text, session, env);
      return;
    }

    // Multimodal Pipelines
    const photoFileId = extractLargestPhotoFileId(msg);
    if (photoFileId) {
      await handleIncomingPhoto(chatId, photoFileId, caption, session, env);
      return;
    }

    if (msg.document?.file_id) {
      await handleIncomingDocument(chatId, msg.document, caption, session, env);
      return;
    }

    const audioFileId = extractAudioFileId(msg);
    if (audioFileId) {
      await handleIncomingAudio(chatId, audioFileId, caption, session, env);
      return;
    }

    if (!text) {
      return sendTelegramText(chatId, "پیام متنی، کد، فایل، ویس یا عکس خود را بفرستید.", env, buildMainKeyboard(session.depth));
    }

    // Special shortcut commands
    let effectivePrompt = text;
    let forcedDomain = null;
    if (text.startsWith("/audit ")) {
      effectivePrompt = `این کد/متن را از نظر امنیتی (XSS, SQLi, SSRF, CSRF, Secret Leak) ممیزی کن و نسخه اصلاح‌شده بده:\n${text.slice(7)}`;
      forcedDomain = "CODING";
    } else if (text.startsWith("/trade ")) {
      effectivePrompt = text.slice(7);
      forcedDomain = "FINANCE";
    } else if (text.startsWith("/svg ")) {
      effectivePrompt = `یک کد استاندارد و کامل <svg> با viewBox دقیق برای این موضوع تولید کن:\n${text.slice(5)}`;
      forcedDomain = "MEDIA_AUDIO_SVG";
    } else if (text.startsWith("/prompt ")) {
      const en = await translatePromptToEnglish(text.slice(8), false, env);
      session.lastOutput = en;
      session.lastFilename = "image-prompt.txt";
      await saveSession(chatId, session, env);
      return sendTelegramText(chatId, `🎨 پرامپت مهندسی‌شده انگلیسی:\n\n${en}`, env);
    }

    const domain = forcedDomain || (session.mode === "AUTO" ? detectIntentDomain(effectivePrompt) : session.mode);
    if (domain === "IMAGE_GEN_ONLY") {
      await handleImageGeneration(chatId, effectivePrompt, session, env);
      return;
    }

    const editedPrefix = isEdited ? "[نسخه ویرایش‌شده پیام کاربر]: " : "";
    await handleTextPipeline(chatId, `${editedPrefix}${effectivePrompt}`, domain, session, env);
  } catch (err) {
    if (targetChatId) {
      await sendTelegramText(
        targetChatId,
        `⚠️ خطای پردازش:\n${redactSecrets(err?.message || "خطای غیرمنتظره", env)}`,
        env
      );
    }
  }
}

/* ============================================================================
 * 4. INTERACTIVE DESIGN WIZARD (WORDPRESS & OTHER SYSTEMS)
 * ============================================================================ */
async function handleDesignWizardStep(chatId, answer, session, env) {
  const w = session.wizard;
  const isWP = w.type === "WORDPRESS";

  if (w.step === 1) {
    w.answers.siteType = answer;
    w.step = 2;
    await saveSession(chatId, session, env);
    return sendTelegramText(
      chatId,
      "🎨 سوال ۲ از ۴:\nسبک بصری و رنگ‌بندی دلخواهتان چیست؟ (مثلاً: مینیمال تاریک با آبی نئونی، شرکتی روشن، مدرن طلایی/سرمه‌ای)",
      env
    );
  }

  if (w.step === 2) {
    w.answers.style = answer;
    w.step = 3;
    await saveSession(chatId, session, env);
    return sendTelegramText(
      chatId,
      "📐 سوال ۳ از ۴:\nمهم‌ترین بخش‌های صفحه اصلی یا صفحات مورد نیاز کدامند؟ (مثلاً: هدر، هیرو، خدمات، نمونه‌کار، وبلاگ، فوتر، فرم تماس)",
      env
    );
  }

  if (w.step === 3) {
    w.answers.sections = answer;
    w.step = 4;
    await saveSession(chatId, session, env);
    return sendTelegramText(
      chatId,
      isWP
        ? "🔐 سوال ۴ از ۴:\nآیا نیاز به امکانات خاص وردپرسی مثل ووکامرس، چندزبانه‌بودن یا سازگاری کامل با المنتور دارید؟ (اگر نه بنویسید «استاندارد»)"
        : "⚙️ سوال ۴ از ۴:\nپشته فنی دلخواه چیست؟ (مثلاً: HTML/CSS/JS خالص، React/Tailwind، یا PHP/Laravel)",
      env
    );
  }

  w.answers.extras = answer;
  const summary = isWP
    ? `طراحی قالب وردپرس امن و حرفه‌ای:\n- نوع سایت: ${w.answers.siteType}\n- سبک و رنگ: ${w.answers.style}\n- بخش‌ها: ${w.answers.sections}\n- امکانات خاص: ${w.answers.extras}`
    : `طراحی قالب سامانه/وب‌اپ:\n- نوع سامانه: ${w.answers.siteType}\n- سبک و رنگ: ${w.answers.style}\n- بخش‌ها: ${w.answers.sections}\n- تکنولوژی: ${w.answers.extras}`;

  session.wizard = null;
  await saveSession(chatId, session, env);

  const fullPrompt = isWP
    ? `${summary}\n\nلطفاً ساختار پوشه قالب، کد کامل فایل‌های کلیدی (style.css، functions.php امن با Nonce و ABSPATH و Enqueue درست، header.php، index.php، footer.php) را با RTL کامل، تایپوگرافی فارسی، Escaping دقیق خروجی‌ها و سرعت بالا تولید کن. در پایان هم چک‌لیست کوتاه امنیت و نصب را بنویس.`
    : `${summary}\n\nلطفاً ساختار فایل‌ها، کد کامل، واکنش‌گرا، RTL و ایمن رابط کاربری را همراه با توضیح کوتاه نصب و نکات امنیتی تولید کن.`;

  await handleTextPipeline(chatId, fullPrompt, isWP ? "WORDPRESS" : "UI_SYSTEM", session, env);
}

/* ============================================================================
 * 5. MULTI-PASS AI PIPELINES (TEXT, FINANCE, CODING, VISION, IMAGE, AUDIO)
 * ============================================================================ */
async function handleTextPipeline(chatId, prompt, domain, session, env) {
  if (!requireAI(env)) {
    return sendTelegramText(chatId, "❌ بایندینگ AI (Workers AI) فعال نیست.", env);
  }

  const statusMsgId = await sendTemporaryStatus(chatId, "⏳ در حال تحلیل درخواست و انتخاب بهترین موتور...", env);

  try {
    let finalOutput = "";
    let usedModel = "";

    // Two-pass Finance Pipeline (DEEP mode only)
    if (domain === "FINANCE" && session.depth === "DEEP") {
      await editTelegramText(chatId, statusMsgId, "📊 مرحله ۱/۲: محاسبات ساختاری و ریسک...", env);
      const calcPrompt = `فقط محاسبات عددی، نسبت ریسک به ریوارد، سطوح کلیدی و منطق سناریوهای این سوال مالی را خلاصه و دقیق استخراج کن:\n${prompt}`;
      const mathPass = await runLLMSafe(MODEL_REGISTRY.DEEP_REASONING, "تو تحلیلگر کمی و ریاضی بازار مالی هستی. کوتاه و دقیق بنویس.", calcPrompt, [], 900, 0.15, env);

      await editTelegramText(chatId, statusMsgId, "🧠 مرحله ۲/۲: تدوین گزارش حرفه‌ای فارسی...", env);
      const synthPrompt = `بر اساس سوال کاربر و این محاسبات کمکی، گزارش کامل معامله‌گری فارسی ارائه بده:\n\nسوال کاربر: ${prompt}\n\nداده‌های کمکی:\n${mathPass || "در دسترس نبود"}`;
      const res = await runDomainChain("FINANCE", synthPrompt, session, env);
      finalOutput = res.text;
      usedModel = res.model;
    } else {
      const res = await runDomainChain(domain, prompt, session, env);
      finalOutput = res.text;
      usedModel = res.model;
    }

    if (!finalOutput) {
      await editTelegramText(chatId, statusMsgId, "❌ هیچ‌یک از مدل‌های زبانی پاسخ ندادند. لطفاً کمی بعد دوباره تلاش کنید.", env);
      return;
    }

    session.history.push({ role: "user", content: prompt.slice(0, 1500) });
    session.history.push({ role: "assistant", content: finalOutput.slice(0, 1800) });
    session.lastOutput = finalOutput;
    session.lastFilename = domain === "CODING" || domain === "WORDPRESS" ? "code-output.js" : domain === "MEDIA_AUDIO_SVG" ? "design.svg" : "response.md";
    await saveSession(chatId, session, env);

    const shortModel = usedModel ? usedModel.split("/").pop() : "auto";
    const footer = `\n\n—\n⚙️ موتور: ${shortModel} | 🆔 سشن: ${session.sessionId}`;
    await deleteTelegramMessage(chatId, statusMsgId, env);
    await sendTelegramText(chatId, `${finalOutput}${footer}`, env);
  } catch (err) {
    await editTelegramText(chatId, statusMsgId, `⚠️ خطا در اجرا: ${redactSecrets(err?.message, env)}`, env);
  }
}

async function runDomainChain(domain, prompt, session, env) {
  const isFast = session.depth === "FAST" && prompt.length < 300;
  const sys = buildSystemPrompt(domain, session.depth);
  const candidates = getCandidateModels(domain, isFast);
  const temp = domain === "CODING" || domain === "WORDPRESS" ? 0.15 : domain === "FINANCE" ? 0.25 : domain === "STRATEGY" ? 0.65 : 0.35;
  const maxTokens = session.depth === "FAST" ? 900 : 2800;

  for (const modelId of candidates) {
    if (isCircuitOpen(modelId)) continue;
    try {
      const text = await runLLMSafe(modelId, sys, prompt, session.history, maxTokens, temp, env);
      if (text) {
        recordCircuitSuccess(modelId);
        return { text, model: modelId };
      }
    } catch (_) {
      recordCircuitFailure(modelId);
    }
  }
  return { text: "", model: "" };
}

function getCandidateModels(domain, isFast) {
  if (isFast) {
    return [MODEL_REGISTRY.FAST_MULTILINGUAL, MODEL_REGISTRY.FALLBACK_LLM, MODEL_REGISTRY.PRIMARY_REASONING];
  }
  switch (domain) {
    case "CODING":
    case "WORDPRESS":
    case "UI_SYSTEM":
    case "MEDIA_AUDIO_SVG":
      return [MODEL_REGISTRY.CODING_SPECIALIST, MODEL_REGISTRY.PRIMARY_REASONING, MODEL_REGISTRY.FAST_MULTILINGUAL, MODEL_REGISTRY.FALLBACK_LLM];
    case "FINANCE":
      return [MODEL_REGISTRY.PRIMARY_REASONING, MODEL_REGISTRY.DEEP_REASONING, MODEL_REGISTRY.FAST_MULTILINGUAL, MODEL_REGISTRY.FALLBACK_LLM];
    default:
      return [MODEL_REGISTRY.PRIMARY_REASONING, MODEL_REGISTRY.FAST_MULTILINGUAL, MODEL_REGISTRY.FALLBACK_LLM];
  }
}

async function runLLMSafe(modelId, systemPrompt, userPrompt, history, maxTokens, temperature, env) {
  const messages = [{ role: "system", content: systemPrompt }];
  if (Array.isArray(history)) {
    for (const h of history.slice(-8)) {
      if (h?.role && h?.content) messages.push({ role: h.role, content: String(h.content) });
    }
  }
  messages.push({ role: "user", content: userPrompt });

  const res = await runWithRetry(
    () =>
      env.AI.run(modelId, {
        messages,
        max_tokens: maxTokens,
        temperature
      }),
    1,
    300
  );
  return extractLLMText(res);
}

/* ============================================================================
 * 6. VISION (TWO-PASS), IMAGE GEN/EDIT, DOCUMENT & AUDIO PIPELINES
 * ============================================================================ */
async function handleIncomingPhoto(chatId, fileId, caption, session, env) {
  if (!requireAI(env)) return sendTelegramText(chatId, "❌ بایندینگ AI فعال نیست.", env);
  const statusMsgId = await sendTemporaryStatus(chatId, "📷 در حال دریافت و پردازش تصویر...", env);

  const imageBytes = await downloadTelegramFile(fileId, env);
  if (!imageBytes) return editTelegramText(chatId, statusMsgId, "❌ دانلود عکس ناموفق بود.", env);

  const isAnalysisOnly = !caption || /^(تحلیل|بررسی|توضیح|متن|ocr|بخوان|چیه|چیست|نقد|چارت|نمودار)/i.test(caption);

  if (isAnalysisOnly && session.mode !== "IMAGE_GEN_EDIT") {
    await editTelegramText(chatId, statusMsgId, "👁 مرحله ۱/۲: استخراج داده‌های تصویر با Vision...", env);
    const extracted = await runVisionAnalysis(
      imageBytes,
      caption || "تمام متن‌ها، اعداد، کندل‌ها، برچسب‌ها و جزئیات بصری مهم این تصویر را دقیق و ساختاریافته استخراج کن.",
      env
    );

    await editTelegramText(chatId, statusMsgId, "🧠 مرحله ۲/۲: تحلیل تخصصی نهایی...", env);
    const domain = detectIntentDomain(`${caption} ${extracted}`);
    const deepRes = await runDomainChain(
      domain,
      `این داده‌ها از تصویر کاربر استخراج شده‌اند:\n${extracted}\n\nدرخواست کاربر: ${caption || "تحلیل کامل و دقیق"}\nلطفاً پاسخ جامع و ساختاریافته به فارسی ارائه بده.`,
      session,
      env
    );

    const finalReply = deepRes.text || extracted;
    session.history.push({ role: "user", content: `[ارسال تصویر] ${caption || "تحلیل تصویر"}` });
    session.history.push({ role: "assistant", content: finalReply.slice(0, 1500) });
    session.lastOutput = finalReply;
    session.lastFilename = "vision-analysis.md";
    await saveSession(chatId, session, env);

    await deleteTelegramMessage(chatId, statusMsgId, env);
    return sendTelegramText(chatId, finalReply, env);
  }

  // Image-to-Image Editing
  await editTelegramText(chatId, statusMsgId, "🎨 در حال بهینه‌سازی پرامپت و ویرایش تصویر...", env);
  const editInstruction = caption || "Enhance lighting, sharpness, clarity and color balance professionally";
  const englishPrompt = await translatePromptToEnglish(editInstruction, true, env);

  try {
    const editedBytes = await runFlux2Klein({
      prompt: englishPrompt,
      inputImageBytes: imageBytes,
      width: 1024,
      height: 1024,
      guidance: 6.5,
      env
    });

    if (editedBytes) {
      session.history.push({ role: "user", content: `[ویرایش تصویر] ${editInstruction}` });
      session.lastOutput = englishPrompt;
      session.lastFilename = "edit-prompt.txt";
      await saveSession(chatId, session, env);
      await deleteTelegramMessage(chatId, statusMsgId, env);
      return sendTelegramPhoto(chatId, editedBytes, `✅ تصویر ویرایش شد (FLUX.2)\n📝 پرامپت: ${englishPrompt.slice(0, 180)}`, env);
    }
  } catch (err) {
    await editTelegramText(chatId, statusMsgId, `⚠️ ویرایش مستقیم تصویر ناموفق بود: ${redactSecrets(err?.message, env)}`, env);
  }
}

async function handleImageGeneration(chatId, userPrompt, session, env) {
  if (!requireAI(env)) return sendTelegramText(chatId, "❌ بایندینگ AI فعال نیست.", env);
  const statusMsgId = await sendTemporaryStatus(chatId, "🎨 در حال مهندسی پرامپت و ساخت تصویر...", env);

  const cleanPrompt = userPrompt
    .replace(/^(بساز|تولید کن|عکس بساز|تصویر بساز|بکش|طراحی کن|generate|create image)\s*/i, "")
    .trim();
  const englishPrompt = await translatePromptToEnglish(cleanPrompt || userPrompt, false, env);

  try {
    const generatedBytes = await runFlux2Klein({ prompt: englishPrompt, inputImageBytes: null, width: 1024, height: 1024, guidance: 7.0, env });
    if (generatedBytes) {
      session.lastOutput = englishPrompt;
      session.lastFilename = "image-prompt.txt";
      await saveSession(chatId, session, env);
      await deleteTelegramMessage(chatId, statusMsgId, env);
      return sendTelegramPhoto(chatId, generatedBytes, `🎨 تصویر ساخته شد (FLUX.2)\n📝 پرامپت: ${englishPrompt.slice(0, 180)}`, env);
    }
  } catch (_) {}

  try {
    const sdxlRes = await runWithRetry(() => env.AI.run(MODEL_REGISTRY.IMAGE_FAST_FALLBACK, { prompt: englishPrompt }), 1, 300);
    const sdxlBytes = await normalizeBinaryOutput(sdxlRes);
    if (sdxlBytes) {
      await deleteTelegramMessage(chatId, statusMsgId, env);
      return sendTelegramPhoto(chatId, sdxlBytes, `🎨 تصویر ساخته شد (SDXL-Lightning)\n📝 پرامپت: ${englishPrompt.slice(0, 180)}`, env);
    }
  } catch (err) {
    await editTelegramText(chatId, statusMsgId, `❌ خطا در ساخت تصویر: ${redactSecrets(err?.message, env)}`, env);
  }
}

async function runFlux2Klein({ prompt, inputImageBytes, width, height, guidance, env }) {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(width || 1024));
  form.append("height", String(height || 1024));
  if (guidance) form.append("guidance", String(guidance));
  if (inputImageBytes) form.append("input_image_0", new Blob([inputImageBytes], { type: "image/jpeg" }), "input.jpg");

  const formResponse = new Response(form);
  const res = await runWithRetry(
    () =>
      env.AI.run(MODEL_REGISTRY.IMAGE_UNIFIED, {
        multipart: {
          body: formResponse.body,
          contentType: formResponse.headers.get("content-type")
        }
      }),
    1,
    300
  );

  if (res && typeof res.image === "string") return base64ToUint8Array(res.image);
  return await normalizeBinaryOutput(res);
}

async function runVisionAnalysis(imageBytes, prompt, env) {
  const res = await runWithRetry(
    () =>
      env.AI.run(MODEL_REGISTRY.VISION_ANALYST, {
        messages: [
          { role: "system", content: "شما متخصص بینایی ماشین و استخراج دقیق متن/داده از تصویر هستید." },
          { role: "user", content: prompt }
        ],
        image: Array.from(new Uint8Array(imageBytes)),
        max_tokens: 1500
      }),
    1,
    300
  );
  return extractLLMText(res) || "داده‌ای از تصویر استخراج نشد.";
}

async function handleIncomingDocument(chatId, doc, caption, session, env) {
  if (!requireAI(env)) return sendTelegramText(chatId, "❌ بایندینگ AI فعال نیست.", env);
  if (doc.file_size && doc.file_size > CONFIG.MAX_FILE_BYTES) {
    return sendTelegramText(chatId, "⚠️ حجم فایل بیشتر از ۱۰ مگابایت است.", env);
  }

  const bytes = await downloadTelegramFile(doc.file_id, env);
  if (!bytes) return sendTelegramText(chatId, "❌ دانلود فایل ناموفق بود.", env);

  const fileName = doc.file_name || "file.txt";
  const mime = doc.mime_type || "";
  const isTextLike = mime.startsWith("text/") || /\.(js|ts|jsx|tsx|py|php|html|css|json|xml|yaml|yml|md|txt|csv|sql|sh|toml|env|log|svg)$/i.test(fileName);
  if (!isTextLike) {
    return sendTelegramText(chatId, `📄 فایل «${fileName}» باینری است. فعلاً فایل‌های متنی/کد/SVG پشتیبانی می‌شوند.`, env);
  }

  const content = new TextDecoder("utf-8", { fatal: false }).decode(bytes).slice(0, 15000);
  const instruction = caption || "این فایل را بررسی، دیباگ، بهینه‌سازی و از نظر امنیتی ممیزی کن.";
  const prompt = `نام فایل: ${fileName}\nدستور کاربر: ${instruction}\n\nمحتوا:\n\`\`\`\n${content}\n\`\`\``;
  await handleTextPipeline(chatId, prompt, session.mode === "AUTO" ? "CODING" : session.mode, session, env);
}

async function handleIncomingAudio(chatId, fileId, caption, session, env) {
  if (!requireAI(env)) return sendTelegramText(chatId, "❌ بایندینگ AI فعال نیست.", env);
  const statusMsgId = await sendTemporaryStatus(chatId, "🎙 در حال تبدیل صدا به متن...", env);

  const audioBytes = await downloadTelegramFile(fileId, env);
  if (!audioBytes) return editTelegramText(chatId, statusMsgId, "❌ دریافت فایل صوتی ناموفق بود.", env);

  try {
    const asrRes = await runWithRetry(() => env.AI.run(MODEL_REGISTRY.AUDIO_ASR, { audio: Array.from(new Uint8Array(audioBytes)) }), 1, 300);
    const transcript = typeof asrRes?.text === "string" ? asrRes.text.trim() : "";
    if (!transcript) return editTelegramText(chatId, statusMsgId, "⚠️ متنی از ویس استخراج نشد.", env);

    await deleteTelegramMessage(chatId, statusMsgId, env);
    await sendTelegramText(chatId, `🎙 متن ویس:\n"${transcript}"`, env);

    const combined = caption ? `${caption}\n\nمتن ویس:\n${transcript}` : transcript;
    const domain = session.mode === "AUTO" ? detectIntentDomain(combined) : session.mode;
    await handleTextPipeline(chatId, combined, domain, session, env);
  } catch (err) {
    await editTelegramText(chatId, statusMsgId, `❌ خطا در پردازش صوت: ${redactSecrets(err?.message, env)}`, env);
  }
}

async function handleTextToSpeech(chatId, text, env) {
  if (!requireAI(env)) return sendTelegramText(chatId, "❌ بایندینگ AI فعال نیست.", env);
  try {
    const enText = await translatePromptToEnglish(text, false, env);
    const ttsRes = await runWithRetry(() => env.AI.run(MODEL_REGISTRY.AUDIO_TTS, { prompt: enText, lang: "en" }), 1, 300);
    const audioBytes = typeof ttsRes?.audio === "string" ? base64ToUint8Array(ttsRes.audio) : await normalizeBinaryOutput(ttsRes);
    if (audioBytes) return sendTelegramAudio(chatId, audioBytes, "🔊 خروجی صوتی (MeloTTS)", env);
    return sendTelegramText(chatId, "⚠️ خروجی صوتی تولید نشد.", env);
  } catch (err) {
    return sendTelegramText(chatId, `❌ خطا در تولید صدا: ${redactSecrets(err?.message, env)}`, env);
  }
}

/* ============================================================================
 * 7. PURE-JS ZERO-DEPENDENCY ZIP BUILDER & /export HANDLER
 * ============================================================================ */
async function handleExportCommand(chatId, session, fmt, env) {
  if (!session.lastOutput) {
    return sendTelegramText(chatId, "⚠️ هنوز خروجی‌ای برای دانلود در این سشن ثبت نشده است.", env);
  }
  const encoder = new TextEncoder();
  const fileBytes = encoder.encode(session.lastOutput);
  const baseName = session.lastFilename || "output.txt";

  if (fmt === "js") {
    return sendTelegramDocument(chatId, fileBytes, baseName, `📄 فایل خروجی سشن ${session.sessionId}`, env);
  }
  const readmeBytes = encoder.encode(`Session: ${session.sessionId}\nExported from Cloudflare Super AI Worker v7.1\nFile: ${baseName}\n`);
  const zipBytes = buildStoreZip([
    { name: baseName, data: fileBytes },
    { name: "readme.txt", data: readmeBytes }
  ]);
  return sendTelegramDocument(chatId, zipBytes, "worker-export.zip", `📦 خروجی فشرده سشن ${session.sessionId}`, env);
}

function buildStoreZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatUint8Arrays([...localParts, ...centralParts, endRecord]);
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function concatUint8Arrays(arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of arrays) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

/* ============================================================================
 * 8. CIRCUIT BREAKER, RETRY, PROMPTS & INTENT DETECTION
 * ============================================================================ */
function isCircuitOpen(modelId) {
  const st = circuitBreakerState.get(modelId);
  if (!st) return false;
  if (st.openUntil && Date.now() < st.openUntil) return true;
  if (st.openUntil && Date.now() >= st.openUntil) circuitBreakerState.delete(modelId);
  return false;
}

function recordCircuitSuccess(modelId) {
  circuitBreakerState.delete(modelId);
}

function recordCircuitFailure(modelId) {
  const st = circuitBreakerState.get(modelId) || { failures: 0, openUntil: 0 };
  st.failures += 1;
  if (st.failures >= CONFIG.CIRCUIT_FAILURE_THRESHOLD) {
    st.openUntil = Date.now() + CONFIG.CIRCUIT_COOLDOWN_MS;
  }
  circuitBreakerState.set(modelId, st);
}

async function runWithRetry(fn, retries = 1, baseDelayMs = 250) {
  let lastError = null;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (i < retries) await new Promise((r) => setTimeout(r, baseDelayMs * (i + 1)));
    }
  }
  throw lastError;
}

function detectIntentDomain(prompt) {
  const p = String(prompt || "").toLowerCase();
  if (/^(عکس بساز|تصویر بساز|تولید عکس|تولید تصویر|طراحی عکس|نقاشی بکش|generate image|draw )/i.test(p)) return "IMAGE_GEN_ONLY";
  if (/(وردپرس|wordpress|woocommerce|ووکامرس|قالب وردپرس|functions\.php)/i.test(p)) return "WORDPRESS";
  if (/(طلا|انس|اونس|فارکس|جفت ارز|یورو|دلار|بیتکوین|اتریوم|کریپتو|پرایس اکشن|اسمارت مانی|ict|فیبوناچی|حد ضرر|استاپ|تارگت|نقطه ورود|مدیریت سرمایه|ریسک به ریوارد|بورس|xauusd|eurusd|btcusd)/i.test(p)) return "FINANCE";
  if (/(کد|برنامه نویسی|برنامه‌نویسی|سایت|وبسایت|اسکریپت|ورکر|کلودفلر|پایتون|جاوااسکریپت|react|next|html|css|php|sql|api|امنیت|نفوذ|تست نفوذ|باگ|دیباگ|سرور|لینوکس|docker|git)/i.test(p)) return "CODING";
  if (/(svg|وکتور|لوگو برداری|وکال|بیت|میکس|مسترینگ|صدا|موزیک|ویدیو|تدوین|سناریو|ریلز|یوتیوب)/i.test(p)) return "MEDIA_AUDIO_SVG";
  if (/(مارکتینگ|بازاریابی|فروش|استراتژی|کسب و کار|برند|تبلیغات|کمپین|قیف فروش|سئو|seo|محتوا)/i.test(p)) return "STRATEGY";
  return "AUTO";
}

function buildSystemPrompt(domain, depth) {
  const style = depth === "FAST"
    ? "پاسخ را کوتاه، سرراست، دقیق و بدون مقدمه اضافه بنویس."
    : "پاسخ را کامل، ساختاریافته، دقیق و عملیاتی به زبان فارسی روان بنویس و در پایان ۲ تا ۳ گام بعدی کاربردی پیشنهاد بده.";

  const base = `تو هسته هوش مصنوعی چندتخصصی نسخه ۷.۱ هستی. ${style}\nاصطلاحات تخصصی را درست حفظ کن، هیچ کدی را نصفه رها نکن و اگر فرض پرریسکی در سوال بود مودبانه اصلاح کن.\n`;

  if (domain === "WORDPRESS") {
    return base + "نقش: معمار ارشد قالب وردپرس با امنیت حداکثری و طراحی چشم‌نواز RTL.\nاستانداردهای الزامی: ABSPATH guard، Nonce verification، esc_html/esc_attr/esc_url، sanitize_*، wp_enqueue_style/script بدون بارگذاری سنگین، و ساختار ماژولار.";
  }
  if (domain === "UI_SYSTEM") {
    return base + "نقش: طراح ارشد UI/UX و معمار فرانت‌اند امن.\nخروجی واکنش‌گرا، مدرن، RTL و همراه با اصول پایه امنیت وب.";
  }
  if (domain === "FINANCE") {
    return base + "نقش: تحلیلگر ارشد بازارهای مالی (طلا، فارکس، کریپتو).\nساختار: ۱) ساختار و روند، ۲) سطوح کلیدی، ۳) سناریوی اصلی (ورود/SL/TP)، ۴) سناریوی جایگزین، ۵) مدیریت ریسک. یادآوری کن تحلیل جنبه آموزشی/تحلیلی دارد.";
  }
  if (domain === "CODING") {
    return base + "نقش: مهندس ارشد نرم‌افزار و متخصص DevSecOps.\nکد تمیز، کامل، ایمن و آماده اجرا ارائه بده و نکات امنیتی مهم (XSS/SQLi/SSRF/CSRF) را رعایت کن.";
  }
  if (domain === "MEDIA_AUDIO_SVG") {
    return base + "نقش: طراح گرافیک برداری SVG و مهندس رسانه/صدا. برای SVG کد کامل با viewBox تحویل بده.";
  }
  if (domain === "STRATEGY") {
    return base + "نقش: مشاور ارشد استراتژی، دیجیتال مارکتینگ، سئو و فروش.";
  }
  return base;
}

/* ============================================================================
 * 9. HELPERS & TELEGRAM API WRAPPERS
 * ============================================================================ */
async function translatePromptToEnglish(text, isEdit, env) {
  try {
    const sys = isEdit
      ? "Convert the photo editing instruction into a concise, highly detailed English image-to-image editing prompt. Output ONLY the English prompt."
      : "Translate and enhance the user's image/speech description into a vivid, cinematic English prompt. Output ONLY the English text.";
    const res = await runLLMSafe(MODEL_REGISTRY.FAST_MULTILINGUAL, sys, text, [], 250, 0.25, env);
    if (res) return res.replace(/^["']|["']$/g, "").trim();
  } catch (_) {}
  return text;
}

function extractLLMText(res) {
  if (!res) return "";
  if (typeof res.response === "string" && res.response.trim()) {
    return res.response.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  }
  if (res.choices?.[0]?.message?.content) {
    return String(res.choices[0].message.content).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  }
  return "";
}

function extractLargestPhotoFileId(msg) {
  if (Array.isArray(msg.photo) && msg.photo.length > 0) return msg.photo[msg.photo.length - 1].file_id;
  if (msg.document?.mime_type?.startsWith("image/")) return msg.document.file_id;
  return null;
}

function extractAudioFileId(msg) {
  return msg.voice?.file_id || msg.audio?.file_id || null;
}

async function downloadTelegramFile(fileId, env) {
  if (!env?.BOT_TOKEN || !fileId) return null;
  try {
    const meta = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`)).json();
    if (!meta.ok || !meta.result?.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${meta.result.file_path}`);
    return res.ok ? await res.arrayBuffer() : null;
  } catch (_) {
    return null;
  }
}

async function normalizeBinaryOutput(res) {
  if (!res) return null;
  if (res instanceof Uint8Array) return res;
  if (res instanceof ArrayBuffer) return new Uint8Array(res);
  if (typeof ReadableStream !== "undefined" && res instanceof ReadableStream) return new Uint8Array(await new Response(res).arrayBuffer());
  return null;
}

function base64ToUint8Array(base64) {
  const clean = base64.replace(/^data:[^;]+;base64,/, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function smartChunkText(text, maxLen = 3800) {
  const s = String(text || "");
  if (s.length <= maxLen) return [s];
  const chunks = [];
  let pos = 0;
  while (pos < s.length) {
    let end = Math.min(pos + maxLen, s.length);
    if (end < s.length) {
      const nl = s.lastIndexOf("\n", end);
      if (nl > pos + 500) end = nl;
    }
    chunks.push(s.slice(pos, end));
    pos = end;
  }
  return chunks;
}

function buildMainKeyboard(depth = "DEEP") {
  return {
    inline_keyboard: [
      [
        { text: "🧠 تشخیص هوشمند", callback_data: "MODE:AUTO" },
        { text: "📈 مالی و فارکس", callback_data: "MODE:FINANCE" }
      ],
      [
        { text: "🎨 ساخت و ویرایش عکس", callback_data: "MODE:IMAGE_GEN_EDIT" },
        { text: "💻 کد و امنیت وب", callback_data: "MODE:CODING" }
      ],
      [
        { text: "🧩 قالب وردپرس", callback_data: "WIZARD:WP" },
        { text: "🖥 قالب سامانه/وب‌اپ", callback_data: "WIZARD:UI" }
      ],
      [
        { text: "🎙 صدا و وکتور SVG", callback_data: "MODE:MEDIA_AUDIO_SVG" },
        { text: "🚀 استراتژی و مارکتینگ", callback_data: "MODE:STRATEGY" }
      ],
      [
        { text: depth === "DEEP" ? "🎚 حالت: عمیق" : "🎚 حالت: سریع", callback_data: "ACTION:TOGGLE_DEPTH" },
        { text: "📦 دانلود ZIP", callback_data: "ACTION:EXPORT" }
      ],
      [
        { text: "🧹 سشن جدید", callback_data: "ACTION:RESET" },
        { text: "📊 وضعیت", callback_data: "ACTION:STATUS" }
      ]
    ]
  };
}

async function sendTemporaryStatus(chatId, text, env) {
  if (!env?.BOT_TOKEN) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text })
    });
    const json = await res.json();
    return json?.result?.message_id || null;
  } catch (_) {
    return null;
  }
}

async function editTelegramText(chatId, messageId, text, env) {
  if (!env?.BOT_TOKEN || !messageId) return sendTelegramText(chatId, text, env);
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/editMessageText`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId, text: String(text || "").slice(0, 3900) })
    });
  } catch (_) {}
}

async function deleteTelegramMessage(chatId, messageId, env) {
  if (!env?.BOT_TOKEN || !messageId) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/deleteMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId })
    });
  } catch (_) {}
}

async function answerCallbackQuery(callbackQueryId, env) {
  if (!env?.BOT_TOKEN || !callbackQueryId) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/answerCallbackQuery`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ callback_query_id: callbackQueryId })
    });
  } catch (_) {}
}

async function sendTelegramText(chatId, text, env, replyMarkup = null) {
  if (!env?.BOT_TOKEN) return;
  const parts = smartChunkText(text || "پاسخی تولید نشد.");
  for (let i = 0; i < parts.length; i++) {
    const payload = { chat_id: chatId, text: parts[i] };
    if (i === parts.length - 1 && replyMarkup) payload.reply_markup = replyMarkup;
    try {
      await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
    } catch (_) {}
  }
}

async function sendTelegramPhoto(chatId, imageBytes, caption, env) {
  if (!env?.BOT_TOKEN || !imageBytes) return;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("photo", new Blob([imageBytes], { type: "image/png" }), "output.png");
  if (caption) form.append("caption", caption.slice(0, 1000));
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, { method: "POST", body: form });
  } catch (_) {}
}

async function sendTelegramAudio(chatId, audioBytes, caption, env) {
  if (!env?.BOT_TOKEN || !audioBytes) return;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("audio", new Blob([audioBytes], { type: "audio/mpeg" }), "speech.mp3");
  if (caption) form.append("caption", caption.slice(0, 1000));
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendAudio`, { method: "POST", body: form });
  } catch (_) {}
}

async function sendTelegramDocument(chatId, fileBytes, filename, caption, env) {
  if (!env?.BOT_TOKEN || !fileBytes) return;
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("document", new Blob([fileBytes], { type: "application/octet-stream" }), filename);
  if (caption) form.append("caption", caption.slice(0, 1000));
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  } catch (_) {}
}

function formatStatusMessage(session, env) {
  return (
    `📊 وضعیت ربات (v7.1):\n` +
    `• سشن فعال: ${session.sessionId}\n` +
    `• حالت کاری: ${CAPABILITY_DOMAINS[session.mode]?.title || session.mode}\n` +
    `• عمق پاسخ: ${session.depth === "DEEP" ? "عمیق" : "سریع"}\n` +
    `• پیام‌های حافظه: ${session.history.length}\n` +
    `• KV_STATE: ${env?.KV_STATE ? "فعال (پایدار)" : "موقت (RAM)"}\n` +
    `• WEBHOOK_SECRET: ${env?.WEBHOOK_SECRET ? "فعال" : "تنظیم نشده"}`
  );
}

function getWelcomeMessage(session) {
  return (
    `🚀 دستیار جامع کلودفلر (نسخه ۷.۱) آماده است\n` +
    `🆔 سشن فعال: ${session.sessionId}\n\n` +
    `• پیام مستقل «سلام» = شروع مکالمه کاملاً جدید\n` +
    `• /wp = ساخت قالب وردپرس امن و مدرن با پرسش‌های کوتاه\n` +
    `• /ui = طراحی قالب سامانه و وب‌اپ\n` +
    `• /img متن = تولید تصویر | ارسال عکس با کپشن = ویرایش تصویر\n` +
    `• /tts متن = تبدیل متن به ویس | ارسال ویس = تبدیل به متن و اجرا\n` +
    `• /audit کد = ممیزی امنیتی | /trade = تحلیل مالی دو مرحله‌ای\n` +
    `• /export zip یا /export js = دریافت آخرین خروجی به صورت فایل\n` +
    `• /fast یا /deep = تغییر سرعت/عمق پاسخ`
  );
}

function getModelsReportMessage() {
  return (
    "⚙️ مدل‌های فعال در Cloudflare Workers AI:\n" +
    `• استدلال اصلی: ${MODEL_REGISTRY.PRIMARY_REASONING}\n` +
    `• استدلال عمیق/مالی: ${MODEL_REGISTRY.DEEP_REASONING}\n` +
    `• سریع و چندزبانه: ${MODEL_REGISTRY.FAST_MULTILINGUAL}\n` +
    `• کد، وردپرس و امنیت: ${MODEL_REGISTRY.CODING_SPECIALIST}\n` +
    `• ساخت/ویرایش تصویر: ${MODEL_REGISTRY.IMAGE_UNIFIED}\n` +
    `• بینایی و OCR: ${MODEL_REGISTRY.VISION_ANALYST}\n` +
    `• صوت ASR / TTS: ${MODEL_REGISTRY.AUDIO_ASR} / ${MODEL_REGISTRY.AUDIO_TTS}`
  );
}

function getCapabilitiesCatalogMessage() {
  return (
    "📚 دپارتمان‌های فعال:\n" +
    "1. تشخیص هوشمند خودکار\n" +
    "2. تحلیل مالی، فارکس، طلا و کریپتو (دو مرحله‌ای)\n" +
    "3. ساخت و ویرایش تصویر و تحلیل چارت (Vision -> LLM)\n" +
    "4. مهندسی کد، امنیت وب و بررسی فایل‌ها\n" +
    "5. طراحی قالب وردپرس امن و مدرن با پرسش‌های کوتاه (/wp)\n" +
    "6. طراحی رابط سایر سامانه‌ها (/ui)\n" +
    "7. صوت، وکتور SVG و خروجی فایل ZIP (/export)\n" +
    "8. استراتژی، مارکتینگ و رشد کسب‌وکار"
  );
}

function renderDashboard(env) {
  const ok = (v) => (v ? '<span style="color:#34d399;font-weight:bold">فعال</span>' : '<span style="color:#fbbf24;font-weight:bold">تنظیم نشده</span>');
  return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>داشبورد کلودفلر ورکر v7.1</title>
<style>body{font-family:Tahoma,sans-serif;background:#090d16;color:#f1f5f9;margin:0;padding:24px;line-height:1.8}.c{max-width:860px;margin:auto;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:24px}h1{color:#38bdf8;margin-top:0}li{margin-bottom:6px}</style>
</head><body><div class="c"><h1>داشبورد دستیار کلودفلر v7.1</h1>
<ul><li>BOT_TOKEN: ${ok(env?.BOT_TOKEN)}</li><li>Workers AI (AI): ${ok(env?.AI)}</li><li>KV_STATE: ${ok(env?.KV_STATE)}</li><li>WEBHOOK_SECRET: ${ok(env?.WEBHOOK_SECRET)}</li><li>ALLOWED_USER_IDS: ${ok(env?.ALLOWED_USER_IDS)}</li></ul>
<p>مسیرها: <code>/</code> ، <code>/health</code> ، <code>/set-webhook</code> ، <code>/webhook</code> ، <code>/dashboard</code></p>
</div></body></html>`;
}
