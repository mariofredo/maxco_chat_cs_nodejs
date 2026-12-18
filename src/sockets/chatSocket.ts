import { Server, Socket } from "socket.io";
import * as chatService from "../services/chatService.js";
import { sendOffHoursReply } from "../services/offHoursService.js";
import { sendChatPush } from "../services/pushService.js";
import { pushTitle } from "../utils/pushTitle.js";
import { deliverSentMessage } from "./messageDelivery.js";
import { sendMessageErrorPayload } from "./sendMessageErrors.js";
import { asRecord, boundedId, boundedString, idString } from "../utils/payload.js";

/** Isi notifikasi push: teks pesan, atau label untuk pesan berupa file. */
function buildPushBody(contentType: number, message: string | null): string {
  if (contentType === 1 && message) {
    return message.length > 200 ? `${message.slice(0, 197)}...` : message;
  }
  return "Sent you an attachment";
}

export function registerChatSocket(io: Server, socket: Socket) {
  // user join chat
  // Every listener reads its frame defensively: a client may emit with no
  // argument, null, a number... and that must never crash the process.
  socket.on("join_chat", async (data: unknown) => {
    try {
      const payload = asRecord(data);
      const chatId = idString(payload?.chatId);
      if (!chatId) return;
      const userId = boundedId(payload?.userId, 100);
      socket.join(`chat_${chatId}`);
      console.log(`User ${userId ?? ""} join room chat_${chatId}`);
    } catch (err) {
      console.error("Error handling join_chat:", err);
    }
  });

  socket.on("send_message", async (data) => {
    try {
      // Never log the message or file_data: chats hold customer data and a
      // file is up to 67 MB of base64.
      const logged = asRecord(data);
      console.log("Received send_message:", {
        chat_id: logged?.chat_id,
        sender_type: logged?.sender_type,
        content_type: logged?.content_type,
      });
      const newMessagePayload = await chatService.sendMessage(data);

      // broadcast ke member (dan event tiket baru bila pesan dipindah dari
      // tiket yang sudah closed)
      deliverSentMessage(io, socket, newMessagePayload);

      // Automatic reply to every message a customer writes to Customer
      // Support outside CS hours. Not awaited: the customer's
      // message and its push never wait for it, and a failure only logs.
      void sendOffHoursReply(newMessagePayload).catch((err) =>
        console.error("off-hours reply failed:", err)
      );

      // Push notification ke device client — hanya pesan dari CRM/admin,
      // bukan balasan client sendiri. Fire-and-forget: push tidak boleh
      // menunda broadcast chat.
      if (newMessagePayload.sender_type !== "user") {
        const chatUserId = newMessagePayload.chat_data?.user_id;
        if (chatUserId) {
          void sendChatPush({
            userId: String(chatUserId),
            chatId: String(newMessagePayload.chat_id),
            title: pushTitle(
              newMessagePayload.chat_data?.category_id,
              newMessagePayload.sender_name
            ),
            body: buildPushBody(
              Number(newMessagePayload.content_type),
              newMessagePayload.message
            ),
          });
        }
      }
    } catch (err) {
      // Pesan yang ditolak (tiket CS closed, file terlalu besar / jenis file
      // tidak diizinkan) tidak disimpan; pengirimnya diberi tahu alasannya.
      const errorPayload = sendMessageErrorPayload(err, data?.chat_id);
      if (errorPayload) {
        socket.emit("send_message_error", errorPayload);
        return;
      }
      console.error("Error handling send_message:", err);
    }
  });


  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });

  socket.on("close_chat", async (data: unknown) => {
    try {
      // The id is echoed in chat_closed as the client sent it (number or string).
      const sentChatId = asRecord(data)?.chatId;
      const chatId = idString(sentChatId);
      if (!chatId) return;
      console.log(`Closing chat ID: ${chatId}`);
      const success = await chatService.closeChat(chatId);
      const chatData = await chatService.getChatById(chatId);
      if (success) {
        io.to(`chat_${chatId}`).emit("chat_closed", { chatId: sentChatId, chatData, reason: "agent" });
        console.log(`Chat ${chatId} closed successfully.`);
      } else {
        console.log(`Chat ${chatId} not found or already closed.`);
      } 
    } catch (err) {
      console.error("Error closing chat:", err);
    }
  });

  socket.on("assigned_admin_chat", async (data: unknown) => {
    try {
      const payload = asRecord(data);
      const chatId = idString(payload?.chatId);
      const adminId = boundedId(payload?.adminId, 100);
      const adminName = boundedString(payload?.adminName, 100);
      if (!chatId || !adminId || !adminName) return;
      console.log(`Assigning admin ${adminName} to chat ID: ${chatId}`);
      const updated = await chatService.assignAdminToChat(chatId, adminId, adminName);
      if (updated) {
        // Echoed as the client sent them (ids may be numbers).
        io.to(`chat_${chatId}`).emit("assigned_admin_chat", {
          chatId: payload?.chatId,
          adminId: payload?.adminId,
          adminName: payload?.adminName,
        });
      }
    } catch (err) {
      console.error("Error assigning admin to chat:", err);
    }
  });

  socket.on("join_user", (data: unknown) => {
    try {
      const userId = boundedId(asRecord(data)?.userId, 100);
      if (!userId) return;
      socket.join(`user_${userId}`);
      console.log(`User (ID: ${userId}) joined channel user_${userId}`);
    } catch (err) {
      console.error("Error handling join_user:", err);
    }
  })
}
