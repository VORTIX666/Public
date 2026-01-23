const { default: makeWASocket, useMultiFileAuthState } = require("@whiskeysockets/baileys")
const { spawn } = require("child_process")

const AUTH_DIR = "./auth"
let current_process = null

async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
    const sock = makeWASocket({ auth: state })

    sock.ev.on("creds.update", saveCreds)

    sock.ev.on("connection.update", (update) => {
        const { connection } = update
        if (connection === "close") {
            console.log("🔴 تم قطع الاتصال، إعادة التشغيل...")
            startBot()
        }
        if (connection === "open") console.log("🟢 البوت متصل الآن ✅")
    })

    sock.ev.on("messages.upsert", async ({ messages }) => {
        const msg = messages[0]
        if (!msg.message || msg.key.fromMe) return

        let text = ""
        if (msg.message.conversation) text = msg.message.conversation
        else if (msg.message.extendedTextMessage) text = msg.message.extendedTextMessage.text
        if (!text) return

        console.log(`رسالة واردة من ${msg.key.remoteJid}: ${text}`)

        // =================== عرض القائمة ===================
        if (text.trim().toUpperCase() === ".MENU") {
            const menuText = `✨ قائمة أوامر البوت ✨

.FB URL|STREAM_KEY  ➤ بدء البث على الفيسبوك
.STOP              ➤ إيقاف البث الجاري
.MENU              ➤ عرض القائمة`
            await sock.sendMessage(msg.key.remoteJid, { text: menuText })
            return
        }

        // =================== إيقاف البث ===================
        if (text.trim().toUpperCase() === ".STOP") {
            if (current_process && !current_process.killed) {
                current_process.kill("SIGKILL")
                current_process = null
                await sock.sendMessage(msg.key.remoteJid, { text: "🛑 تم إيقاف البث!" })
                console.log("🛑 البث تم إيقافه")
            } else {
                await sock.sendMessage(msg.key.remoteJid, { text: "⚠️ لا يوجد بث جاري!" })
            }
            return
        }

        // =================== بدء البث ===================
        if (text.toUpperCase().startsWith(".FB")) {
            const cleanText = text.trim().replace(/^\.\w+\s*/, "")
            const [m3u8_url, stream_key] = cleanText.split("|", 2)

            if (!m3u8_url || !stream_key) {
                await sock.sendMessage(msg.key.remoteJid, { text: "❌ صيغة غير صحيحة. يجب أن تكون: URL|STREAM_KEY" })
                return
            }

            await sock.sendMessage(msg.key.remoteJid, { text: "⏳ جاري بدء البث..." })

            try {
                const rtmp_url = `rtmps://live-api-s.facebook.com:443/rtmp/${stream_key.trim()}`

                if (current_process && !current_process.killed) {
                    current_process.kill('SIGKILL')
                    current_process = null
                }

                current_process = spawn("ffmpeg", [
                    "-re",
                    "-i", m3u8_url.trim(),
                    "-c", "copy",
                    "-f", "flv",
                    rtmp_url
                ])

                let started = false

                current_process.stderr.on("data", async (data) => {
                    const line = data.toString()

                    if (!started && line.includes("frame=")) {
                        started = true
                        await sock.sendMessage(msg.key.remoteJid, { text: "✅ تم البث!" })
                        console.log("🎥 البث بدأ بنجاح")
                    }

                    if (!started && line.toLowerCase().includes("error")) {
                        started = true
                        await sock.sendMessage(msg.key.remoteJid, { text: "❌ حدث خطأ أثناء بدء البث." })
                        console.log("❌ خطأ في البث:", line)
                        current_process.kill('SIGKILL')
                        current_process = null
                    }
                })

                current_process.on("exit", (code) => {
                    if (!started) {
                        sock.sendMessage(msg.key.remoteJid, { text: "❌ فشل البث." })
                        console.log("❌ FFmpeg خرج بالكود:", code)
                        current_process = null
                    }
                })

            } catch (e) {
                console.log("❌ استثناء:", e)
                await sock.sendMessage(msg.key.remoteJid, { text: "❌ حدث خطأ أثناء بدء البث." })
            }
        }
    })
}

startBot()