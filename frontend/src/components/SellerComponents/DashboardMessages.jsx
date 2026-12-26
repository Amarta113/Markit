import React, { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { useSearchParams } from 'react-router-dom'
import { AiOutlineArrowRight, AiOutlineSend } from 'react-icons/ai'
import { TfiGallery } from 'react-icons/tfi'
import axios from 'axios'
import { io } from 'socket.io-client'
import { format } from 'timeago.js'
import { toast } from 'react-toastify'
import { server, socket_url } from '../../server'

const socketId = io(socket_url, { transports: ['websocket'] })

const otherMember = (chat, me) => chat?.members?.find((member) => member !== me)

const Avatar = ({ user, className }) => {
    const src = user?.avatar?.url || (typeof user?.avatar === 'string' ? user.avatar : '')
    return src ? (
        <img src={src} alt="" className={`${className} shrink-0 rounded-full object-cover`} />
    ) : (
        <span aria-hidden="true" className={`${className} flex shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-800`}>
            {(user?.name || 'U').charAt(0).toUpperCase()}
        </span>
    )
}

const DashboardMessages = () => {
    const { seller } = useSelector((state) => state.seller)
    const [searchParams, setSearchParams] = useSearchParams()
    const [conversations, setConversations] = useState([])
    const [messages, setMessages] = useState([])
    const [newMessage, setNewMessage] = useState('')
    const [userData, setUserData] = useState(null)
    const [onlineUser, setOnlineUser] = useState([])
    const listRef = useRef(null)
    const stickToBottomRef = useRef(true)
    const currentChatRef = useRef(null)
    const sendingRef = useRef(false)

    const selectedId = searchParams.get('conversation')
    const currentChat = conversations.find((chat) => chat._id === selectedId) || null
    const visibleMessages = messages.filter((message) => message.conversationId === currentChat?._id)
    const activeUser = userData && userData._id === otherMember(currentChat, seller?._id) ? userData : null

    const onlineCheck = (chat) => onlineUser.some((online) => online.userId === otherMember(chat, seller?._id))

    useEffect(() => {
        currentChatRef.current = currentChat
    }, [currentChat])

    useEffect(() => {
        if (!seller?._id) return
        const handleMessage = (data) => {
            if (currentChatRef.current?._id !== data.conversationId) return
            const incoming = { ...data, sender: data.senderId, createdAt: data.createdAt || Date.now() }
            // Only de-duplicate when there is an id to compare
            setMessages((previous) => incoming._id && previous.some((m) => m._id === incoming._id)
                ? previous
                : [...previous, incoming])
        }
        const handleUsers = (users) => setOnlineUser(users)
        const handleLastMessage = ({ conversationId, lastMessage, lastMessageId }) => {
            setConversations((previous) => previous.map((chat) => (
                chat._id === conversationId ? { ...chat, lastMessage, lastMessageId } : chat
            )))
        }
        const handleConnect = () => socketId.emit('addUser', seller._id)

        socketId.on('connect', handleConnect)
        socketId.on('getMessage', handleMessage)
        socketId.on('getUsers', handleUsers)
        socketId.on('getLastMessage', handleLastMessage)
        if (socketId.connected) handleConnect()

        return () => {
            socketId.emit('removeUser')
            socketId.off('connect', handleConnect)
            socketId.off('getMessage', handleMessage)
            socketId.off('getUsers', handleUsers)
            socketId.off('getLastMessage', handleLastMessage)
        }
    }, [seller?._id])

    useEffect(() => {
        if (!seller?._id) return
        let cancelled = false
        axios.get(`${server}/conversation/get-all-conversation-seller/${seller._id}`, { withCredentials: true })
            .then(({ data }) => { if (!cancelled) setConversations(data.conversations || []) })
            .catch((error) => toast.error(error?.response?.data?.message || 'Unable to load conversations'))
        return () => { cancelled = true }
    }, [seller?._id])

    const chatId = currentChat?._id
    const userId = otherMember(currentChat, seller?._id)

    useEffect(() => {
        setNewMessage('') // a draft must not follow you into another chat
        stickToBottomRef.current = true
        if (!chatId) return
        let cancelled = false

        axios.get(`${server}/message/get-all-messages/${chatId}`)
            .then(({ data }) => {
                if (cancelled) return
                setMessages((previous) => {
                    const loaded = data.messages || []
                    const ids = new Set(loaded.map((m) => m._id))
                    return [...loaded, ...previous.filter((m) => m.conversationId === chatId && !ids.has(m._id))]
                })
            })
            .catch((error) => toast.error(error?.response?.data?.message || 'Unable to load messages'))

        axios.get(`${server}/user/user-info/${userId}`)
            .then(({ data }) => { if (!cancelled) setUserData(data.user) })
            .catch((error) => toast.error(error?.response?.data?.message || 'Unable to load this user'))

        return () => { cancelled = true }
    }, [chatId, userId])

    // Scroll only the message pane, and only if the reader is near the bottom
    useEffect(() => {
        const list = listRef.current
        if (list && stickToBottomRef.current) list.scrollTop = list.scrollHeight
    }, [chatId, visibleMessages.length])

    const handleScroll = () => {
        const list = listRef.current
        if (list) stickToBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    }

    const sendMessageHandler = async (event) => {
        event.preventDefault()
        const text = newMessage.trim()
        if (!text || !currentChat || !seller?._id || sendingRef.current) return
        sendingRef.current = true
        const conversationId = currentChat._id

        try {
            const { data } = await axios.post(
                `${server}/message/create-new-message`,
                { sender: seller._id, senderId: seller._id, text, conversationId },
                { withCredentials: true }
            )
            const saved = data.message
            stickToBottomRef.current = true
            setMessages((previous) => previous.some((m) => m._id === saved._id) ? previous : [...previous, saved])
            if (currentChatRef.current?._id === conversationId) setNewMessage('')
            socketId.emit('sendMessage', {
                ...saved,
                senderId: seller._id,
                receiverId: otherMember(currentChat, seller._id),
                conversationId,
            })

            const preview = { lastMessage: text, lastMessageId: seller._id }
            try {
                await axios.put(`${server}/conversation/update-last-message/${conversationId}`, preview, { withCredentials: true })
                setConversations((previous) => previous.map((chat) => (
                    chat._id === conversationId ? { ...chat, ...preview } : chat
                )))
                socketId.emit('updateLastMessage', { conversationId, ...preview })
            } catch (error) {
                toast.error(error?.response?.data?.message || 'Unable to update conversation preview')
            }
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Unable to send message')
        } finally {
            sendingRef.current = false
        }
    }

    return (
        <div className="flex h-[85vh] w-[90%] flex-col overflow-hidden rounded bg-white">
            {!currentChat ? (
                <>
                    <h1 className="bg-slate-400 py-3 text-center text-[30px] font-Poppins">All Messages</h1>
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {conversations.map((chat) => (
                            <MessageList
                                key={chat._id}
                                data={chat}
                                me={seller?._id}
                                online={onlineCheck(chat)}
                                onSelect={() => setSearchParams({ conversation: chat._id })}
                            />
                        ))}
                        {!conversations.length && <p className="p-6 text-center text-gray-500">No conversations yet.</p>}
                    </div>
                </>
            ) : (
                <>
                    <header className="flex items-center justify-between bg-slate-200 p-3">
                        <div className="flex min-w-0 items-center gap-3">
                            <Avatar user={activeUser} className="h-[60px] w-[60px]" />
                            <div className="min-w-0">
                                <h2 className="truncate text-[18px] font-semibold">{activeUser?.name || 'User'}</h2>
                                <p className="text-[12px] font-medium text-green-600">{onlineCheck(currentChat) ? 'Active Now' : ''}</p>
                            </div>
                        </div>
                        <button type="button" aria-label="Back to all messages" onClick={() => setSearchParams({})}>
                            <AiOutlineArrowRight size={25} />
                        </button>
                    </header>

                    <div ref={listRef} onScroll={handleScroll} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2">
                        {visibleMessages.map((message, index) => {
                            const senderId = message.sender?._id || message.sender || message.senderId?._id || message.senderId
                            const mine = String(senderId) === String(seller?._id)
                            return (
                                <div key={message._id || index} className={`flex w-full ${mine ? 'justify-end' : 'justify-start'}`}>
                                    {!mine && <Avatar user={activeUser} className="mr-3 h-10 w-10" />}
                                    <div className={`flex max-w-[75%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                                        <p className={`whitespace-pre-wrap break-words rounded-lg p-2.5 text-[15px] ${
                                            mine ? 'rounded-br-none bg-[#38c776] text-white' : 'rounded-bl-none bg-gray-200 text-black'
                                        }`}>
                                            {message.text}
                                        </p>
                                        {message.createdAt && <time className="pt-1 text-[12px] text-gray-700">{format(message.createdAt)}</time>}
                                    </div>
                                </div>
                            )
                        })}
                    </div>

                    <form onSubmit={sendMessageHandler} className="flex items-center gap-3 border-t p-3">
                        <TfiGallery size={20} className="shrink-0 text-gray-500" />
                        <div className="relative min-w-0 flex-1">
                            <input
                                type="text"
                                aria-label="Write a message"
                                placeholder="Enter your message..."
                                value={newMessage}
                                onChange={(event) => setNewMessage(event.target.value)}
                                className="w-full rounded border border-gray-300 py-2 pl-3 pr-12"
                            />
                            <button type="submit" aria-label="Send message" className="absolute right-4 top-1/2 -translate-y-1/2 text-emerald-600">
                                <AiOutlineSend size={22} />
                            </button>
                        </div>
                    </form>
                </>
            )}
        </div>
    )
}

const MessageList = ({ data, me, online, onSelect }) => {
    const [user, setUser] = useState(null)
    const userId = otherMember(data, me)

    useEffect(() => {
        if (!userId) return
        let cancelled = false
        axios.get(`${server}/user/user-info/${userId}`)
            .then(({ data }) => { if (!cancelled) setUser(data.user) })
            .catch((error) => console.error(error))
        return () => { cancelled = true }
    }, [userId])

    return (
        <button type="button" onClick={onSelect} className="flex w-full items-center p-3 text-left hover:bg-slate-200">
            <span className="relative shrink-0">
                <Avatar user={user} className="h-[50px] w-[50px]" />
                <span className={`absolute right-0 top-0 h-[14px] w-[14px] rounded-full border-2 border-white ${online ? 'bg-green-400' : 'bg-[#c7b9b9]'}`} />
            </span>
            <span className="min-w-0 flex-1 pl-3">
                <span className="block truncate text-[18px] font-medium">{user?.name || 'User'}</span>
                <span className="block truncate text-[16px] text-[#000c]">
                    {data.lastMessage
                        ? `${data.lastMessageId === me ? 'You: ' : ''}${data.lastMessage}`
                        : 'Start a new conversation'}
                </span>
            </span>
        </button>
    )
}

export default DashboardMessages