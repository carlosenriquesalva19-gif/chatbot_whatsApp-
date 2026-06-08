#!/usr/bin/env node

const http = require("http");
const crypto = require("crypto");

const secret = "cambia-este-secreto";

function sendWebhook(body) {
  const bodyStr = JSON.stringify(body);
  const signature = "sha256=" + crypto.createHmac("sha256", secret).update(bodyStr).digest("hex");

  return new Promise((resolve, reject) => {
    const options = {
      hostname: "127.0.0.1",
      port: 3000,
      path: "/webhook",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": bodyStr.length,
        "X-OpenWA-Signature": signature
      }
    };

    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        resolve({ status: res.statusCode, body: data });
      });
    });

    req.on("error", reject);
    req.write(bodyStr);
    req.end();
  });
}

async function runTests() {
  console.log("🧪 Probando el bot con múltiples mensajes...\n");

  const tests = [
    {
      name: "Mensaje simple 'Hola'",
      payload: {
        event: "message.received",
        data: {
          id: "test-001",
          from: "5512345678900@c.us",
          body: "Hola",
          type: "chat",
          fromMe: false,
          isGroup: false,
          contact: { pushName: "Juan" }
        }
      }
    },
    {
      name: "Número 1 (seleccionar menú)",
      payload: {
        event: "message.received",
        data: {
          id: "test-002",
          from: "5512345678900@c.us",
          body: "1",
          type: "chat",
          fromMe: false,
          isGroup: false,
          contact: { pushName: "Juan" }
        }
      }
    },
    {
      name: "Comando admin /pedidos (sin autorizar)",
      payload: {
        event: "message.received",
        data: {
          id: "test-003",
          from: "5587654321000@c.us",
          body: "/pedidos",
          type: "chat",
          fromMe: false,
          isGroup: false,
          contact: { pushName: "Admin No Auth" }
        }
      }
    }
  ];

  for (const test of tests) {
    try {
      console.log(`📤 ${test.name}`);
      const result = await sendWebhook(test.payload);
      console.log(`   ✅ Status: ${result.status}`);
      if (result.body !== "OK") {
        console.log(`   Response: ${result.body.substring(0, 100)}`);
      }
    } catch (error) {
      console.log(`   ❌ Error: ${error.message}`);
    }
    console.log();
  }

  console.log("✅ Pruebas completadas. Revisa la consola del bot para ver cómo procesó los mensajes.");
}

runTests().catch(console.error);
