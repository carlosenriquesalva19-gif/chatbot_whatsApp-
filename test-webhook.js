#!/usr/bin/env node

const http = require("http");
const crypto = require("crypto");

const payload = {
  event: "message.received",
  data: {
    id: "test-msg-001",
    from: "5512345678900@c.us",
    body: "Hola",
    type: "chat",
    fromMe: false,
    isGroup: false,
    contact: {
      pushName: "Carlos Test"
    }
  }
};

const body = JSON.stringify(payload);
const secret = "cambia-este-secreto";
const signature = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");

const options = {
  hostname: "127.0.0.1",
  port: 3000,
  path: "/webhook",
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Content-Length": body.length,
    "X-OpenWA-Signature": signature
  }
};

console.log("📤 Enviando mensaje de prueba al bot...");
console.log("Body:", body);
console.log("Signature:", signature);

const req = http.request(options, (res) => {
  let data = "";
  res.on("data", (chunk) => { data += chunk; });
  res.on("end", () => {
    console.log("\n✅ Respuesta del bot:");
    console.log("Status:", res.statusCode);
    console.log("Content:", data);
  });
});

req.on("error", (e) => {
  console.error("❌ Error:", e.message);
});

req.write(body);
req.end();
