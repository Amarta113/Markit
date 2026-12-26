import React, { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { io } from 'socket.io-client'
import { format } from 'timeago.js'
import axios from 'axios'
import { AiOutlineArrowRight, AiOutlineSend } from 'react-icons/ai'
import { TfiGallery } from 'react-icons/tfi'
import { toast } from 'react-toastify'
import { server, socket_url } from '../server.js'
import Header from '../components/Layout/Header.jsx'
import ProfileSidebar from '../components/UserComponents/ProfileSidebar.jsx'

const socketId = io(socket_url, { transports: ['websocket'] })

const Avatar = ({ user, className = 'h-11 w-11' }) => {
    const src = user?.avatar?.url || (typeof user?.avatar === 'string' ? user.avatar : '')

    return src ? (
        <img src={src} alt="" className={`${className} shrink-0 rounded-full object-cover`} />
    ) : (
        <span
            aria-hidden="true"
            className={`${className} flex shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-800`}
        >
            {(user?.name || 'S').charAt(0).toUpperCase()}
        </span>
    )
}

const UserInbox = () => {
    const { user } = useSelector((state) => state.user)
    const [searchParams, setSearchParams] = useSearchParams()
    const [conversations, setConversations] = useState([])
    const [messages, setMessages] = useState([])
    const [newMessage, setNewMessage] = useState('')
    const [userData, setUserData] = useState(null)
    const [onlineUser, setOnlineUser] = useState([])
    const navigate = useNavigate()
    const messageListRef = useRef(null)
    const stickToBottomRef = useRef(true)
    const scrolledChatRef = useRef(null)
    const currentChatRef = useRef(null)
    const selectedConversationId = searchParams.get('conversation') || [...searchParams.keys()][0]
    const currentChat = conversations.find((conversation) => conversation._id === selectedConversationId) || null
    const visibleMessages = messages.filter((message) => message.conversationId === currentChat?._id)
    // Ignore the previous chat's profile while the new one loads
    const activeUser = currentChat?.members.includes(userData?._id) ? userData : null

    const selectConversation = (conversation) => {
        currentChatRef.current = conversation
        setSearchParams({ conversation: conversation._id })
    }

    useEffect(() => {
        currentChatRef.current = currentChat
    }, [currentChat])

    useEffect(() => {
        if (!user?._id) return

        const handleMessage = (data) => {
            const incomingMessage = {
                _id: data._id,
                conversationId: data.conversationId,
                sender: data.senderId,
                text: data.text,
                images: data.images,
                createdAt: data.createdAt || Date.now(),
            }
            const activeChat = currentChatRef.current
            if (activeChat?._id === data.conversationId) {
                setMessages((previous) => previous.some((message) => message._id === incomingMessage._id)
                    ? previous
                    : [...previous, incomingMessage])
            }
        }
        const handleUsers = (users) => setOnlineUser(users)
        const handleLastMessage = ({ conversationId, lastMessage, lastMessageId }) => {
            setConversations((previous) => previous.map((conversation) => (
                conversation._id === conversationId
                    ? { ...conversation, lastMessage, lastMessageId }
                    : conversation
            )))
        }
        const handleConnect = () => socketId.emit('addUser', user._id)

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
    }, [user?._id])

    useEffect(() => {
        if (!user?._id) return
        let cancelled = false
        const getConversations = async () => {
            try {
                const { data } = await axios.get(
                    `${server}/conversation/get-all-conversation-user/${user._id}`,
                    { withCredentials: true }
                )
                if (!cancelled) setConversations(data.conversations)
            } catch (error) {
                toast.error(error?.response?.data?.message || 'Unable to load conversations')
            }
        }
        getConversations()
        return () => { cancelled = true }
    }, [user?._id])

    useEffect(() => {
        if (!currentChat?._id || !user?._id) return
        let cancelled = false
        const otherMemberId = currentChat.members.find((member) => member !== user._id)

        const loadConversation = async () => {
            try {
                const [messagesResponse, userResponse] = await Promise.all([
                    axios.get(`${server}/message/get-all-messages/${currentChat._id}`),
                    axios.get(`${server}/user/user-info/${otherMemberId}`),
                ])
                if (cancelled) return
                setMessages((previous) => {
                    const loaded = messagesResponse.data.messages || []
                    const loadedIds = new Set(loaded.map((message) => message._id))
                    const liveMessages = previous.filter((message) =>
                        message.conversationId === currentChat._id && !loadedIds.has(message._id)
                    )
                    return [...loaded, ...liveMessages]
                })
                setUserData(userResponse.data.user)
            } catch (error) {
                if (!cancelled) {
                    toast.error(error?.response?.data?.message || 'Unable to load this conversation')
                }
            }
        }
        loadConversation()
        return () => { cancelled = true }
    }, [currentChat?._id, currentChat?.members, user?._id])

    // Follow new messages unless the reader has scrolled up to older ones
    useEffect(() => {
        const list = messageListRef.current
        if (scrolledChatRef.current !== currentChat?._id) {
            scrolledChatRef.current = currentChat?._id
            stickToBottomRef.current = true
        }
        if (list && stickToBottomRef.current) list.scrollTop = list.scrollHeight
    }, [currentChat?._id, visibleMessages.length])

    const handleScroll = () => {
        const list = messageListRef.current
        if (!list) return
        stickToBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    }

    const onlineCheck = (conversation) => {
        const memberId = conversation.members.find((member) => member !== user?._id)
        return onlineUser.some((online) => online.userId === memberId)
    }

    const sendMessageHandler = async (event) => {
        event.preventDefault()
        const text = newMessage.trim()
        if (!text || !currentChat?._id || !user?._id) return

        try {
            const { data } = await axios.post(
                `${server}/message/create-new-message`,
                { sender: user._id, senderId: user._id, text, conversationId: currentChat._id },
                { withCredentials: true }
            )
            const savedMessage = data.message
            stickToBottomRef.current = true // always show the message you just sent
            setMessages((previous) => previous.some((message) => message._id === savedMessage._id)
                ? previous
                : [...previous, savedMessage])
            setNewMessage('')

            const receiverId = currentChat.members.find((member) => member !== user._id)
            socketId.emit('sendMessage', {
                ...savedMessage,
                senderId: user._id,
                receiverId,
                conversationId: currentChat._id,
            })
            try {
                await axios.put(
                    `${server}/conversation/update-last-message/${currentChat._id}`,
                    { lastMessage: text, lastMessageId: user._id },
                    { withCredentials: true }
                )
                setConversations((previous) => previous.map((conversation) => (
                    conversation._id === currentChat._id
                        ? { ...conversation, lastMessage: text, lastMessageId: user._id }
                        : conversation
                )))
                socketId.emit('updateLastMessage', {
                    conversationId: currentChat._id,
                    lastMessage: text,
                    lastMessageId: user._id,
                })
            } catch (error) {
                toast.error(error?.response?.data?.message || 'Unable to update conversation preview')
            }
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Unable to send message')
        }
    }

    // 4 is the Inbox item; other items open the profile page on that tab
    const handleSidebar = (id) => {
        if (id !== 4) navigate('/profile', { state: { active: id } })
    }

    return (
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#f5f5f5]">
            <Header />
            <main className="mx-auto flex min-h-0 w-[90%] max-w-7xl flex-1 gap-3 py-6">
                <div className="w-[60px] shrink-0 md:w-[280px]">
                    <ProfileSidebar active={4} setActive={handleSidebar} />
                </div>

                <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded bg-white shadow-sm">
                    {!currentChat ? (
                        <>
                            <h1 className="bg-slate-400 py-3 text-center text-[30px] font-Poppins">All Messages</h1>
                            <div className="min-h-0 flex-1 overflow-y-auto">
                                {conversations.map((conversation) => (
                                    <MessageList
                                        key={conversation._id}
                                        data={conversation}
                                        me={user?._id}
                                        online={onlineCheck(conversation)}
                                        onSelect={() => selectConversation(conversation)}
                                    />
                                ))}
                                {!conversations.length && (
                                    <p className="p-6 text-center text-gray-500">No conversations yet.</p>
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            <header className="flex items-center justify-between bg-slate-200 p-3">
                                <div className="flex min-w-0 items-center gap-3">
                                    <Avatar user={activeUser} className="h-[60px] w-[60px]" />
                                    <div className="min-w-0">
                                        <h2 className="truncate text-[18px] font-semibold">{activeUser?.name || 'Seller'}</h2>
                                        <p className="text-[12px] font-medium text-green-600">
                                            {onlineCheck(currentChat) ? 'Active Now' : ''}
                                        </p>
                                    </div>
                                </div>
                                <button type="button" aria-label="Back to all messages" onClick={() => setSearchParams({})}>
                                    <AiOutlineArrowRight size={25} />
                                </button>
                            </header>

                            <div ref={messageListRef} onScroll={handleScroll} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2">
                                {visibleMessages.map((message, index) => {
                                    const senderId = message.sender?._id || message.sender || message.senderId?._id || message.senderId
                                    const mine = String(senderId) === String(user?._id)
                                    return (
                                        <div
                                            key={message._id || `${message.createdAt}-${index}`}
                                            className={`flex w-full ${mine ? 'justify-end' : 'justify-start'}`}
                                        >
                                            {!mine && <Avatar user={activeUser} className="mr-3 h-10 w-10" />}
                                            <div className={`flex max-w-[75%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                                                <p className={`whitespace-pre-wrap break-words rounded-lg p-2.5 text-[15px] ${
                                                    mine ? 'rounded-br-none bg-[#38c776] text-white' : 'rounded-bl-none bg-gray-200 text-black'
                                                }`}>
                                                    {message.text}
                                                </p>
                                                {message.createdAt && (
                                                    <time className="pt-1 text-[12px] text-gray-700">{format(message.createdAt)}</time>
                                                )}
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
            </main>
        </div>
    )
}

const MessageList = ({ data, me, online, onSelect }) => {
    const [otherUser, setOtherUser] = useState(null)
    const otherUserId = data.members.find((member) => member !== me)

    useEffect(() => {
        if (!otherUserId) return
        let cancelled = false
        axios.get(`${server}/user/user-info/${otherUserId}`)
            .then((response) => {
                if (!cancelled) setOtherUser(response.data.user)
            })
            .catch((error) => {
                toast.error(error?.response?.data?.message || 'Unable to load conversation participant')
            })
        return () => { cancelled = true }
    }, [otherUserId])

    return (
        <button
            type="button"
            className={`flex w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-200`}
            onClick={onSelect}
        >
            <span className="relative shrink-0">
                <Avatar user={otherUser} className="h-12 w-12" />
                <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white ${online ? 'bg-green-500' : 'bg-slate-400'}`} />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{otherUser?.name || 'Seller'}</span>
                <span className="block truncate text-sm text-slate-500">
                    {data.lastMessage
                        ? `${data.lastMessageId === me ? 'You: ' : ''}${data.lastMessage}`
                        : 'Start a conversation'}
                </span>
            </span>
        </button>
    )
}

export default UserInbox