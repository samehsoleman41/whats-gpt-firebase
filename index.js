// index.js (ESM)

// ===== Imports =====
import pkg from "qrcode-terminal";
import Whatsapp from "whatsapp-web.js";
import { initializeApp } from "firebase/app";
import { getDatabase, ref, get, set, child } from "firebase/database";
import express from "express";
import qr2 from "qrcode";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import { config as dotenvConfig } from "dotenv";
import { aiReply } from "./ai-router.js";

// ===== Env =====
dotenvConfig();

const { Client, LocalAuth } = Whatsapp;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ===== App =====
const appEx = express();
appEx.use(express.urlencoded({ extended: true }));
appEx.use(express.json());

// ===== Firebase =====
const firebaseConfig = {
  apiKey: process.env.API_KEY,
  authDomain: process.env.AUTH_DOMAIN,
  databaseURL: process.env.DATABASE_URL,
  projectId: process.env.PROJECT_ID,
  storageBucket: process.env.STORAGE_BUCKET,
  messagingSenderId: process.env.MESSAGING_SENDER_ID,
  appId: process.env.APP_ID,
};
const app = initializeApp(firebaseConfig);
const database = getDatabase(app, process.env.DATABASE_URL);
const dbRef = ref(database);

const sanitizePhone = (p) => (p || "").toString().replace(/[^\d]/g, "");
const lastMsgAt = new Map();
const USER_COOLDOWN_MS = 2000;
const MAX_TURNS = 6;

// صفحة رئيسية
appEx.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

// استلام البيانات من الفورم
appEx.post("/submit", (req, res) => {
  const phone = sanitizePhone(req.body.phoneNumber);
  const message = (req.body.message || "").toString();
  const url = `/authenticate/${encodeURIComponent(phone)}/${encodeURIComponent(message)}`;
  return res.redirect(url);
});

// نقطة تشغيل البوت
appEx.get("/authenticate/:phoneNumber/:promt?", (req, res) => {
  const phoneNumber = sanitizePhone(decodeURIComponent(req.params.phoneNumber || ""));

  let promt = decodeURIComponent(req.params.promt || "");
  if (!promt) {
    try {
      promt = fs.readFileSync(path.join(__dirname, "prompt.txt"), "utf-8");
    } catch {
      promt = "";
    }
  }

  let arr_chat = [{ role: "system", content: promt }];

  const sessionName = `session-${phoneNumber}`;
  const client = new Client({
    authStrategy: new LocalAuth({
      clientId: sessionName,
      dataPath: path.join(__dirname, ".wwebjs_auth"),
    }),
    webVersionCache: { type: "none" },
    puppeteer: {
      executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
    },
  });

  client.on("qr", (qrCode) => {
    pkg.generate(qrCode, { small: true });
    qr2.toDataURL(qrCode, (err, src) => {
      if (err) return res.send("Error generating QR code");
      res.send(`
        <html>
        <body style="background:#111;color:#fff;text-align:center;font-family:Arial,Helvetica,sans-serif">
          <h2>QRCode Generated</h2>
          <img src="${src}" alt="QR" />
        </body>
        </html>
      `);
    });
  });

  client.on("ready", () => console.log("Client is ready!"));
  client.initialize();

  client.on("message", async (message) => {
    try {
      const chat = await message.getChat();
      const userId = String(chat.id.user || "unknown");

      const now = Date.now();
      const last = lastMsgAt.get(userId) || 0;
      if (now - last < USER_COOLDOWN_MS) return;
      lastMsgAt.set(userId, now);

      let existing = [];
      const snap = await get(child(dbRef, `links/test/${userId}`));
      if (snap.exists() && Array.isArray(snap.val().messages)) {
        existing = snap.val().messages;
      } else {
        existing = arr_chat;
      }

      existing.push({ role: "user", content: message.body });

      const systemMsg = existing[0] && existing[0].role === "system"
        ? existing[0]
        : { role: "system", content: promt };
      const recent = existing.slice(-MAX_TURNS);
      const messagesToSend = [systemMsg, ...recent];

      const { provider, content } = await aiReply(messagesToSend);
      const reply = content || "…";

      await message.reply(reply);

      existing.push({ role: "assistant", content: reply });
      if (existing.length > 40) existing.splice(1, existing.length - 41);
      await set(ref(database, `links/test/${userId}`), { messages: existing });

      console.log("AI provider used:", provider);
    } catch (e) {
      console.error("Handler error:", e?.status || "", e?.message || "", e?.response?.data || "");
      try { await message.reply("الخدمة مزدحمة مؤقتًا. سنحاول مجددًا بعد قليل."); } catch (_) {}
    }
  });
});

// Endpoint للفحص
appEx.get("/health", (_, res) => res.send("OK"));

const PORT = process.env.PORT || 3500;
appEx.listen(PORT, () => console.log(`Example app listening on port ${PORT}!`));
