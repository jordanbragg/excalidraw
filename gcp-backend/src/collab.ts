import { Server as SocketIOServer } from "socket.io";

import type { Server as HttpServer } from "node:http";
import type { Socket } from "socket.io";

import { verifyFirebaseToken } from "./auth.js";
import { config, isOriginAllowed } from "./config.js";

const COLLAB_PROTOCOL = 2;

type FollowPayload = {
  userToFollow: {
    socketId: string;
    username: string;
  };
  action: "FOLLOW" | "UNFOLLOW";
};

export const attachCollabServer = (httpServer: HttpServer): SocketIOServer => {
  const io = new SocketIOServer(httpServer, {
    transports: ["websocket", "polling"],
    maxHttpBufferSize: 10 * 1024 * 1024, // 10 MiB
    pingTimeout: 60_000,
    pingInterval: 25_000,
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Origin not allowed: ${origin}`));
        }
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  if (config.requireAuthAll) {
    io.use(async (socket, next) => {
      const authToken =
        typeof socket.handshake.auth?.token === "string"
          ? socket.handshake.auth.token
          : undefined;
      const header = socket.handshake.headers.authorization;
      const bearerToken =
        typeof header === "string" && header.startsWith("Bearer ")
          ? header.slice("Bearer ".length).trim()
          : undefined;

      const result = await verifyFirebaseToken(authToken || bearerToken);
      if (!result.ok) {
        return next(new Error(result.message));
      }
      return next();
    });
  }

  const socketProtocols = new Map<string, 1 | 2>();
  // targetSocketId -> Set of follower socketIds
  const followersByTarget = new Map<string, Set<string>>();

  const emitRoomUsers = (roomID: string, excludeSocketId?: string) => {
    const roomSet = io.sockets.adapter.rooms.get(roomID);
    const clients = roomSet
      ? Array.from(roomSet).filter((id) => id !== excludeSocketId)
      : [];

    if (clients.length === 0) {
      return;
    }

    const legacy = clients.filter((id) => (socketProtocols.get(id) ?? 1) === 1);
    io.in(roomID).emit(
      "room-user-change",
      clients,
      legacy.length > 0 ? { legacy } : undefined,
    );
  };

  const handleJoinRoom = async (
    socket: Socket,
    roomID: string,
    protocol: 1 | 2,
  ) => {
    if (!roomID || typeof roomID !== "string") {
      return;
    }

    socketProtocols.set(socket.id, protocol);
    await socket.join(roomID);

    const roomSet = io.sockets.adapter.rooms.get(roomID);
    const clients = roomSet ? Array.from(roomSet) : [];

    if (clients.length <= 1) {
      socket.emit("first-in-room");
    } else {
      socket.broadcast.to(roomID).emit("new-user", socket.id, protocol);
    }

    emitRoomUsers(roomID);
  };

  const removeFollowerFromAll = (followerId: string) => {
    for (const [targetId, followers] of followersByTarget.entries()) {
      if (followers.delete(followerId)) {
        io.to(targetId).emit("user-follow-room-change", Array.from(followers));
        if (followers.size === 0) {
          followersByTarget.delete(targetId);
        }
      }
    }
    followersByTarget.delete(followerId);
  };

  io.on("connection", (socket) => {
    socket.emit("init-room", { protocol: COLLAB_PROTOCOL });

    socket.on("join-room", (roomID: string) => {
      void handleJoinRoom(socket, roomID, 1);
    });

    socket.on("join-room-v2", (roomID: string) => {
      void handleJoinRoom(socket, roomID, 2);
    });

    socket.on(
      "server-broadcast",
      (roomID: string, encryptedData: ArrayBuffer, iv: Uint8Array) => {
        socket.broadcast.to(roomID).emit("client-broadcast", encryptedData, iv);
      },
    );

    socket.on(
      "server-volatile-broadcast",
      (roomID: string, encryptedData: ArrayBuffer, iv: Uint8Array) => {
        socket.volatile.broadcast
          .to(roomID)
          .emit("client-broadcast", encryptedData, iv);
      },
    );

    socket.on(
      "server-broadcast-v2",
      (roomID: string, message: ArrayBuffer) => {
        socket.broadcast.to(roomID).emit("client-broadcast-v2", message);
      },
    );

    socket.on(
      "server-volatile-broadcast-v2",
      (roomID: string, message: ArrayBuffer) => {
        socket.volatile.broadcast
          .to(roomID)
          .emit("client-broadcast-v2", message);
      },
    );

    socket.on("user-follow", (payload: FollowPayload) => {
      const targetId = payload?.userToFollow?.socketId;
      if (!targetId) {
        return;
      }

      if (payload.action === "FOLLOW") {
        let followers = followersByTarget.get(targetId);
        if (!followers) {
          followers = new Set();
          followersByTarget.set(targetId, followers);
        }
        followers.add(socket.id);
        io.to(targetId).emit("user-follow-room-change", Array.from(followers));
      } else if (payload.action === "UNFOLLOW") {
        const followers = followersByTarget.get(targetId);
        if (followers?.delete(socket.id)) {
          io.to(targetId).emit(
            "user-follow-room-change",
            Array.from(followers),
          );
          if (followers.size === 0) {
            followersByTarget.delete(targetId);
          }
        }
      }
    });

    socket.on("disconnecting", () => {
      for (const roomID of socket.rooms) {
        if (roomID !== socket.id) {
          emitRoomUsers(roomID, socket.id);
        }
      }
      removeFollowerFromAll(socket.id);
      socketProtocols.delete(socket.id);
    });
  });

  return io;
};
