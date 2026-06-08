import makeWASocket, { DisconnectReason, useMultiFileAuthState, type AnyMessageContent, type WAMessage } from "@whiskeysockets/baileys";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exec } from "node:child_process";
import Pino from "pino";
import QRCode from "qrcode";
import { config } from "../config.js";
import { handleIncomingMessage } from "../flows/orderFlow.js";
import { handleAdminCommand, isAdminCommandText } from "../flows/adminFlow.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SESSION_DIR = path.resolve(__dirname, "../../.bot-session");
const QR_FILE_PATH = path.resolve(SESSION_DIR, "whatsapp-qr.png");

let client: ReturnType<typeof makeWASocket> | null = null;
let isConnected = false;
let isReady = false;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;

const logger = Pino({ level: "warn" });

export async function initializeWhatsApp(): Promise<void> {
  if (client && isReady) {
    console.log("✅ WhatsApp ya está inicializado");
    return;
  }

  console.log("🔗 Inicializando WhatsApp con Baileys...");

  await fs.promises.mkdir(SESSION_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);

  client = makeWASocket({
    auth: state,
    logger,
    browser: ["Ubuntu", "Chrome", "120.0.0.1"],
  });

  // Guarda credenciales cuando se actualizan
  client.ev.on("creds.update", saveCreds);

  // Maneja mensajes entrantes
  client.ev.on("messages.upsert", async (upsert) => {
    if (upsert.type !== "notify") {
      return;
    }

    for (const message of upsert.messages as WAMessage[]) {
      try {
        if (!message.message || message.key.fromMe) {
          continue;
        }

        const chatId = message.key.remoteJid;
        if (!chatId || chatId.endsWith("@broadcast") || chatId === "status@broadcast") {
          continue;
        }

        const text = extractTextFromMessage(message.message);
        if (!text) {
          continue;
        }

        const senderName = message.pushName ?? undefined;
        const reply = await routeIncomingWhatsAppMessage(chatId, text, senderName);
        if (reply) {
          await client?.sendMessage(chatId, { text: reply });
        }
      } catch (error) {
        console.error("Error procesando mensaje entrante de WhatsApp:", error);
      }
    }
  });

  // Maneja desconexión
  client.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log("\n📱 ESCANEA ESTE QR CON TU WhatsApp:");
      console.log("(Abre WhatsApp → Configuración → Dispositivos conectados)\n");

      try {
        await fs.promises.mkdir(SESSION_DIR, { recursive: true });
        await QRCode.toFile(QR_FILE_PATH, qr, {
          width: 300,
          margin: 2,
        });
        console.log(`QR guardado en: ${QR_FILE_PATH}`);
        await openQrFile(QR_FILE_PATH);
        console.log("Abre ese archivo PNG con el Explorador de Windows y escanéalo.");
      } catch (err) {
        console.log("No se pudo guardar o abrir el QR en PNG:", err);
        console.log("QR directo:", qr);
      }

      console.log("\n⏱️  Tienes 30 segundos para escanear...\n");
    }

    if (connection === "connecting") {
      console.log("⏳ Conectando...");
      isConnected = false;
      isReady = false;
    }

    if (connection === "open") {
      console.log("✅ ¡Conectado a WhatsApp!");
      isConnected = true;
      isReady = true;
      reconnectAttempts = 0; // Reset contador de reintentos al conectar exitosamente
    }

    if (connection === "close") {
      const errorObj = lastDisconnect?.error as any;
      const statusCode = errorObj?.statusCode || errorObj?.output?.statusCode;
      const disconnectReason = errorObj?.message || errorObj?.output?.message || errorObj || "unknown reason";
      console.log("⚠️ Connection closed:", disconnectReason);
      isConnected = false;
      isReady = false;
      client = null;

      // 401/403 Unauthorized = credenciales expiradas, necesita nuevo QR
      // Connection Failure sin código = problema de red temporal, reintentar
      const isSessionExpired = statusCode === 401 || statusCode === 403;
      
      if (!isSessionExpired && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts++;
        const delayMs = Math.min(3000 + reconnectAttempts * 2000, 30000);
        console.log(`⚠️ Error temporal (intento ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}). Reintentando en ${delayMs}ms...`);
        setTimeout(() => {
          initializeWhatsApp().catch(console.error);
        }, delayMs);
      } else if (isSessionExpired) {
        reconnectAttempts = 0;
        console.log("❌ Sesión expirada (401/403). Necesita escanear el QR de nuevo.");
        setTimeout(() => {
          initializeWhatsApp().catch(console.error);
        }, 2000);
      } else {
        console.log(`❌ Máximo de reintentos (${MAX_RECONNECT_ATTEMPTS}) alcanzado. Verifica tu conexión a internet.`);
        console.log("⏳ Reintentando en 30 segundos...");
        setTimeout(() => {
          reconnectAttempts = 0;
          initializeWhatsApp().catch(console.error);
        }, 30000);
      }
    }
  });
}

export async function getWhatsAppClient(): Promise<ReturnType<typeof makeWASocket>> {
  if (!client) {
    await initializeWhatsApp();
  }

  if (!client) {
    throw new Error("No se pudo inicializar WhatsApp");
  }

  return client;
}

export function isWhatsAppReady(): boolean {
  return isReady && isConnected;
}

async function openQrFile(filePath: string): Promise<void> {
  if (process.platform === "win32") {
    exec(`start "" "${filePath}"`, (error) => {
      if (error) {
        console.warn("No se pudo abrir el PNG automáticamente:", error.message);
      }
    });
  } else if (process.platform === "darwin") {
    exec(`open "${filePath}"`, (error) => {
      if (error) {
        console.warn("No se pudo abrir el PNG automáticamente:", error.message);
      }
    });
  } else {
    exec(`xdg-open "${filePath}"`, (error) => {
      if (error) {
        console.warn("No se pudo abrir el PNG automáticamente:", error.message);
      }
    });
  }
}

export async function sendTextMessage(
  chatId: string,
  text: string,
): Promise<void> {
  try {
    if (!isReady) {
      console.warn(`⚠️ WhatsApp no está listo aún. Mensaje no enviado a ${chatId}`);
      return;
    }

    const sock = await getWhatsAppClient();
    await sock.sendMessage(chatId, { text });
    console.log(`📤 Mensaje enviado a ${chatId}`);
  } catch (error) {
    console.warn(
      `⚠️ Error enviando mensaje a ${chatId}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

export async function sendDocumentMessage(
  chatId: string,
  file: Buffer,
  filename: string,
  caption?: string,
): Promise<void> {
  try {
    if (!isReady) {
      console.warn(`⚠️ WhatsApp no está listo aún. Documento no enviado a ${chatId}`);
      return;
    }

    const sock = await getWhatsAppClient();
    await sock.sendMessage(chatId, {
      document: file,
      mimetype: "application/pdf",
      fileName: filename,
      caption: caption || undefined,
    });
    console.log(`📄 Documento enviado a ${chatId}`);
  } catch (error) {
    console.warn(
      `⚠️ Error enviando documento a ${chatId}:`,
      error instanceof Error ? error.message : error,
    );
  }
}

export async function ensureSessionExists(): Promise<void> {
  await initializeWhatsApp();
}

export async function getSessionStatus(): Promise<{
  ready: boolean;
  connected: boolean;
  clientId?: string;
}> {
  return {
    ready: isReady,
    connected: isConnected,
    clientId: client?.user?.id,
  };
}

function extractTextFromMessage(message: any): string | null {
  if ("conversation" in message && typeof message.conversation === "string") {
    return message.conversation;
  }

  if (
    "extendedTextMessage" in message &&
    message.extendedTextMessage?.text
  ) {
    return message.extendedTextMessage.text;
  }

  if ("imageMessage" in message && message.imageMessage?.caption) {
    return message.imageMessage.caption;
  }

  if ("videoMessage" in message && message.videoMessage?.caption) {
    return message.videoMessage.caption;
  }

  if ("documentMessage" in message && message.documentMessage?.caption) {
    return message.documentMessage.caption;
  }

  if ("buttonsResponseMessage" in message && message.buttonsResponseMessage?.selectedButtonId) {
    return message.buttonsResponseMessage.selectedButtonId;
  }

  if ("listResponseMessage" in message && message.listResponseMessage?.singleSelectReply?.selectedRowId) {
    return message.listResponseMessage.singleSelectReply.selectedRowId;
  }

  return null;
}

async function routeIncomingWhatsAppMessage(
  chatId: string,
  text: string,
  senderName?: string,
): Promise<string | null> {
  if (
    isAdminCommandText(text) &&
    config.restaurant.adminChatIds.includes(chatId)
  ) {
    const adminResult = await handleAdminCommand(text, chatId);
    if (adminResult?.customerNotification) {
      await sendTextMessage(
        adminResult.customerNotification.chatId,
        adminResult.customerNotification.text,
      );
    }
    return adminResult?.reply ?? null;
  }

  return await handleIncomingMessage(chatId, text, senderName);
}
