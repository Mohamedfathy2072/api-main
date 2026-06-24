const { Server } = require("socket.io");
const Logger = require("./util/logger");
let io = null;

function initSocket(server) {
    io = new Server(server, {
        cors: {
            origin: "*",
            credentials: true,
        },
        transports: ["websocket"],
        pingInterval: 25000,
        pingTimeout: 60000,
        allowEIO3: true,
    });

    io.on("connection", (socket) => {
        Logger.info("\u2705 User connected:", socket.id);

        socket.on("join-room", (room) => {
            socket.join(room);
            Logger.info(`${socket.id} joined room: ${room}`);
        });

        socket.on("disconnect", (reason) => {
            Logger.warn("\u274c Disconnected:", reason);
        });
    });
}

function getIO() {
    if (!io) throw new Error("Socket.io not initialized yet");
    return io;
}

module.exports = { initSocket, getIO };
