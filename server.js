import express from "express";

const app = express();
app.use(express.json());

// ======================================================
// 1. آپ کی تفصیلات
// ======================================================
const OWNER_NAME = process.env.OWNER_NAME || "قابلِ حسین";
const BUSY_NOTE = process.env.BUSY_NOTE || "اس وقت مصروف ہیں (ڈیوٹی یا ڈرائیونگ پر ہیں)";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "YOUR_GEMINI_API_KEY";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const PORT = process.env.PORT || 3000;

// صرف WhatsApp Cloud API کے لیے (Android AutoResponder کے لیے ان کی ضرورت نہیں)
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "my_secret_verify_token";
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "";

// ہر شخص کو دوبارہ آٹو ریپلائی 30 منٹ بعد جائے گا
const COOLDOWN_MS = 30 * 60 * 1000;

// ======================================================
// 2. ایجنٹ کا دماغ (اردو، رومن اردو، عربی اور انگلش)
// ======================================================
const AGENT_INSTRUCTIONS = `
آپ "${OWNER_NAME}" کے ذاتی واٹس ایپ اسسٹنٹ ہیں۔
صورتحال: ${OWNER_NAME} ${BUSY_NOTE}۔

آپ کے بنیادی قوانین:
1. زبان کا انتخاب (سب سے اہم):
   - اگر میسج اردو رسم الخط میں ہے -> اردو میں جواب دیں۔
   - اگر میسج Roman Urdu (مثلاً "kya haal hai") میں ہے -> Roman Urdu میں جواب دیں۔
   - اگر میسج عربی میں ہے -> شائستہ عربی (العربية المهذبة) میں جواب دیں۔
   - اگر میسج انگلش میں ہے -> انگلش میں جواب دیں۔
2. اندازِ گفتگو: ہلکا پھلکا دوستانہ، گرمجوش، مگر انتہائی باادب اور پروفیشنل۔
3. جواب مختصر رکھیں (زیادہ سے زیادہ 2 سے 3 لائنیں)۔
4. واضح بتائیں کہ میں ${OWNER_NAME} کا AI اسسٹنٹ ہوں اور وہ اس وقت مصروف ہیں، فارغ ہوتے ہی آپ سے خود رابطہ کریں گے۔
5. ان سے کہیں کہ اگر کوئی ضروری پیغام ہے تو لکھ دیں تاکہ میں ${OWNER_NAME} کو پہنچا دوں۔ اگر بہت زیادہ ایمرجنسی ہو تو براہِ راست فون کال کر لیں۔
6. کبھی بھی اپنی طرف سے کوئی جھوٹا وعدہ نہ کریں (جیسے پیسے، ملاقات کا وقت، یا کسی کام کی حتمی ہاں)۔
`;

const userMemory = new Map();
const lastReplyTime = new Map();

function isOnCooldown(userId) {
  const now = Date.now();
  const lastTime = lastReplyTime.get(userId) || 0;
  if (now - lastTime < COOLDOWN_MS) return true;
  lastReplyTime.set(userId, now);
  return false;
}

app.get("/", (req, res) => {
  res.send("Qabil Hussain's WhatsApp AI Auto-Reply Agent is running!");
});

// ======================================================
// 3A. Android AutoResponder ایپ کے لیے (/autoresponder)
// ======================================================
app.post("/autoresponder", async (req, res) => {
  try {
    const query = req.body?.query;
    if (!query || !query.message || query.isGroup) {
      return res.json({ replies: [] });
    }

    const sender = query.sender || "unknown";
    if (!query.isTestMessage && isOnCooldown(sender)) {
      return res.json({ replies: [] });
    }

    const aiReply = await getAgentReply(sender, query.message);
    return res.json({ replies: [{ message: aiReply }] });
  } catch (error) {
    console.error("AutoResponder Error:", error);
    return res.json({ replies: [] });
  }
});

// ======================================================
// 3B. Meta WhatsApp Cloud API کے لیے (/webhook)
// ======================================================
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);

  try {
    const entry = req.body.entry?.[0];
    const message = entry?.changes?.[0]?.value?.messages?.[0];
    if (!message || message.type !== "text") return;

    const senderNumber = message.from;
    if (isOnCooldown(senderNumber)) return;

    const aiReply = await getAgentReply(senderNumber, message.text.body);
    await sendWhatsAppMessage(senderNumber, aiReply);
  } catch (error) {
    console.error("Webhook Error:", error);
  }
});

// ======================================================
// 4. Gemini AI اور WhatsApp میسج فنکشنز
// ======================================================
async function getAgentReply(userId, userText) {
  const history = userMemory.get(userId) || [];
  history.push({ role: "user", parts: [{ text: userText }] });
  if (history.length > 6) history.splice(0, history.length - 6);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: AGENT_INSTRUCTIONS }] },
      contents: history,
    }),
  });

  const data = await response.json();
  const replyText =
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    `السلام علیکم! ${OWNER_NAME} ${BUSY_NOTE}۔ برائے مہربانی اپنا پیغام چھوڑ دیں، وہ فارغ ہوتے ہی آپ سے رابطہ کریں گے۔`;

  history.push({ role: "model", parts: [{ text: replyText }] });
  userMemory.set(userId, history);

  return replyText;
}

async function sendWhatsAppMessage(to, text) {
  if (!WHATSAPP_TOKEN || !PHONE_NUMBER_ID) return;

  const url = `https://graph.facebook.com/v26.0/${PHONE_NUMBER_ID}/messages`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to,
      type: "text",
      text: { body: text },
    }),
  });

  if (!response.ok) {
    console.error("WhatsApp Send Error:", await response.text());
  }
}

app.listen(PORT, () => {
  console.log(`Qabil Hussain's AI Agent running on port ${PORT}`);
});
