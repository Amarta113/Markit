import { Server } from 'socket.io'
import http from 'http'
import express from 'express'
import cors from 'cors'
import "dotenv/config"

const app = express()
const server = http.createServer(app)
const io = new Server(server)

app.use(cors())
app.use(express.json())

const users = new Map()

const getOnlineUsers = () => Array.from(users, ([userId, socketIds]) => ({
    userId,
    socketId: socketIds.values().next().value
}))

const addUser = (userId, socketId) => {
    const id = String(userId)
    const socketIds = users.get(id) || new Set()
    socketIds.add(socketId)
    users.set(id, socketIds)
}

const removeUser = (userId, socketId) => {
    const socketIds = users.get(userId)
    if (!socketIds) return
    socketIds.delete(socketId)
    if (socketIds.size === 0) users.delete(userId)
}

io.on("connection", (socket) => {
    socket.on("addUser", (userId) => {
        socket.data.userId = String(userId)
        addUser(userId, socket.id)
        io.emit("getUsers", getOnlineUsers())
    })

    socket.on("sendMessage", ({senderId, receiverId, conversationId, text, images, _id, createdAt}) => {
        if (!socket.data.userId || String(senderId) !== socket.data.userId || !receiverId || !conversationId) return
        const socketIds = users.get(String(receiverId))
        if (!socketIds) return
        const message = { _id, senderId, receiverId, conversationId, text, images, createdAt }
        for (const socketId of socketIds) {
            io.to(socketId).emit("getMessage", message)
        }
    })

    socket.on("removeUser", () => {
        if (!socket.data.userId) return
        removeUser(socket.data.userId, socket.id)
        socket.data.userId = null
        io.emit("getUsers", getOnlineUsers())
    })

    socket.on("messageSeen", ({senderId, receiverId, messageId}) => {
        const socketIds = users.get(String(senderId))
        if (!socketIds) return
        for (const socketId of socketIds) {
            io.to(socketId).emit("messageSeen", { senderId, receiverId, messageId })
        }
    })

    socket.on("updateLastMessage", ({conversationId, lastMessage, lastMessageId}) => {
        if (!conversationId) return
        io.emit("getLastMessage", { conversationId, lastMessage, lastMessageId })
    })

    socket.on('disconnect', () => {
        if (socket.data.userId) {
            removeUser(socket.data.userId, socket.id)
            io.emit("getUsers", getOnlineUsers())
        }
    })
})

app.get('/', (req, res) => {
    res.status(200).json({ success: true, message: "Socket server is running" })
})

const port = process.env.PORT || 4001
server.listen(port, () => {
    console.log(`Server is running on Port: ${port}`)
})