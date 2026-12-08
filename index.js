/**
 * =====================================================================
 * Project: LIUXESE - Render Bot-Token Version
 * =====================================================================
 */

require('dotenv').config();
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { joinVoiceChannel, getVoiceConnection, VoiceConnectionStatus } = require('@discordjs/voice');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const express = require('express');

process.on('unhandledRejection', (err) => {
    console.error('[UNHANDLED REJECTION]', err?.message || err);
});
process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT EXCEPTION]', err?.message || err);
});

if (ffmpegPath && process.platform !== 'win32') {
    execFile('chmod', ['+x', ffmpegPath], (err) => {
        if (err) console.error('[FFMPEG CHMOD ERR]', err.message);
    });
}

const app = express();
const PORT = process.env.PORT || process.env.RENDER_PORT || 10000;

app.get('/', (req, res) => {
    res.status(200).send('LIUXESE Bot is alive!');
});

app.get('/health', (req, res) => {
    const activeCount = clients.filter(({ client: c }) => c && c.isReady() && c.user).length;
    res.status(200).json({ status: 'alive', total: clients.length, active: activeCount });
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SYS] Web server is running and listening on port ${PORT}`);
});

const DEFAULT_ADMIN_ID = process.env.ADMIN_ID || "1429412320194592811";
let adminList = [DEFAULT_ADMIN_ID];

function loadBotTokens() {
    const collected = [];

    for (let i = 1; i <= 60; i++) {
        const val = process.env[`TOKEN_${i}`];
        if (val && val.trim()) collected.push(val.trim());
    }

    for (const [key, value] of Object.entries(process.env)) {
        if (!value || !value.trim()) continue;
        if (/^(BOT_TOKEN|TOKEN|DISCORD_TOKEN)_[A-Z0-9_]+$/i.test(key)) {
            collected.push(value.trim());
        }
    }

    if (process.env.BOT_TOKENS) {
        for (const item of process.env.BOT_TOKENS.split(',')) {
            if (item.trim()) collected.push(item.trim());
        }
    }

    if (process.env.TOKENS) {
        for (const item of process.env.TOKENS.split(',')) {
            if (item.trim()) collected.push(item.trim());
        }
    }

    return [...new Set(collected)];
}

const TOKENS = loadBotTokens();

if (TOKENS.length === 0) {
    console.error('[ERROR] 환경변수에 봇 토큰이 없습니다. (TOKEN_1, TOKEN_2 ... 또는 TOKENS 설정 필요)');
}

const maskToken = (token) => {
    if (!token) return "UNKNOWN****";
    const clean = token.trim();
    const visible = clean.slice(0, 3);
    const maskedLen = Math.max(6, Math.min(18, clean.length - 3));
    return `${visible}${'*'.repeat(maskedLen)}`;
};

const prefixFilePath = path.join(__dirname, 'prefix.json');
const ttFilePath = path.join(__dirname, 'tt.txt');

const loadPrefix = () => {
    try {
        if (fs.existsSync(prefixFilePath)) {
            const data = fs.readFileSync(prefixFilePath, 'utf8');
            const parsed = JSON.parse(data);
            return parsed.prefix || ">";
        }
    } catch (err) {}
    return ">";
};

const savePrefix = (prefix) => {
    try {
        fs.writeFileSync(prefixFilePath, JSON.stringify({ prefix }, null, 2), 'utf8');
    } catch (err) {}
};

const state = {
    prefix: loadPrefix(),
    autoReaction: null,
    dmTasks: {},
    sfTargets: {},
    relayTimers: [],
    relayGeneration: 0,
    isRelaying: false,
    relayInterval: 100,
    relayRandomRange: null,
    dmInterval: 150,
    isVoiceBusy: false
};

const clients = [];
const processedMessageIds = new Set();

const markMessageOnce = (messageId) => {
    if (!messageId) return false;
    if (processedMessageIds.has(messageId)) return false;
    processedMessageIds.add(messageId);
    if (processedMessageIds.size > 500) {
        const first = processedMessageIds.values().next().value;
        processedMessageIds.delete(first);
    }
    return true;
};

const getRepresentativeClient = (guildId) => {
    if (guildId) {
        const inGuild = clients.find(({ client: c }) => c && c.isReady() && c.user && c.guilds.cache.has(guildId));
        if (inGuild) return inGuild.client;
    }
    const firstReady = clients.find(({ client: c }) => c && c.isReady() && c.user);
    return firstReady ? firstReady.client : null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getRandomSixDigit = () => Math.floor(100000 + Math.random() * 900000);

const randomUniformMs = (minMs, maxMs) => minMs + Math.random() * (maxMs - minMs);

const getNextRelayDelayMs = () => {
    if (state.relayRandomRange) {
        return randomUniformMs(state.relayRandomRange.minMs, state.relayRandomRange.maxMs);
    }
    return Math.max(10, state.relayInterval);
};

let cachedTtWords = null;
let lastTtLoad = 0;

const getRandomTtWord = () => {
    const now = Date.now();
    if (!cachedTtWords || now - lastTtLoad > 5000) {
        try {
            if (fs.existsSync(ttFilePath)) {
                const data = fs.readFileSync(ttFilePath, 'utf8');
                const lines = data.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
                if (lines.length > 0) {
                    cachedTtWords = lines;
                    lastTtLoad = now;
                }
            }
        } catch (err) {}
    }
    if (cachedTtWords && cachedTtWords.length > 0) {
        return cachedTtWords[Math.floor(Math.random() * cachedTtWords.length)];
    }
    return "코린찬양해라";
};

const generateLicenseKey = () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 4; i++) {
        result += Math.floor(1000 + Math.random() * 9000);
        if (i < 3) result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
};

const getTextChannelFast = (cli, channelId) => {
    if (!cli || !cli.isReady()) return Promise.resolve(null);
    const cached = cli.channels.cache.get(channelId);
    if (cached && typeof cached.send === 'function') return Promise.resolve(cached);
    return cli.channels.fetch(channelId).then(ch => (ch && typeof ch.send === 'function' ? ch : null)).catch(() => null);
};

const clearAllRelayTimers = () => {
    state.isRelaying = false;
    state.relayGeneration += 1;
    if (Array.isArray(state.relayTimers)) {
        for (const t of state.relayTimers) clearTimeout(t);
        state.relayTimers = [];
    } else if (state.relayTimers) {
        clearTimeout(state.relayTimers);
        state.relayTimers = [];
    }
};

const clearAllDmTasks = () => {
    for (const key in state.dmTasks) {
        const task = state.dmTasks[key];
        if (task) {
            if (task.timer) clearTimeout(task.timer);
            if (task.interval) clearInterval(task.interval);
            delete state.dmTasks[key];
        }
    }
};

const leaveAllVoiceChannels = (guildId) => {
    for (const { client: cli } of clients) {
        try {
            if (!cli || !cli.user) continue;
            const group = `bot_${cli.user.id}`;
            const legacyConnection = getVoiceConnection(guildId, cli.user.id);
            if (legacyConnection) legacyConnection.destroy();

            const connection = getVoiceConnection(guildId, group);
            if (connection) connection.destroy();
        } catch (err) {
            console.error("[VOICE EXIT]", err.message);
        }
    }
};

console.log("========================================");
console.log(" [SYS] LIUXESE BOT-TOKEN 가동 중...");
console.log("========================================");

TOKENS.forEach((token, index) => {
    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildVoiceStates,
            GatewayIntentBits.GuildMessageReactions,
            GatewayIntentBits.DirectMessages
        ],
        partials: [Partials.Channel, Partials.Message]
    });
    clients.push({ token, client });

    client.once('ready', () => {
        console.log(`[SYS] Bot #${index + 1} 인증 완료: ${client.user.tag}`);
    });

    client.on('messageCreate', async (message) => {
        try {
            if (!message || !message.author || message.author.bot) return;

            const userId = message.author.id;
            if (!adminList.includes(userId)) return;

            // 같은 서버에 여러 봇이 있어도 한 메시지는 딱 1번만 처리
            if (!markMessageOnce(message.id)) return;

            const repClient = getRepresentativeClient(message.guild?.id) || client;
            const currentPrefix = state.prefix;

            if (state.autoReaction) {
                message.react(state.autoReaction).catch(() => {});
            }

            if (!message.content) return;

            const hasPrefix = message.content.startsWith(currentPrefix);
            const bodyText = hasPrefix ? message.content.slice(currentPrefix.length).trim() : message.content.trim();
            if (!bodyText) return;

            const args = bodyText.split(/ +/);
            const rawCommand = args.shift();
            const command = rawCommand.toLowerCase();
            const param = args.join(" ");

            const sendGuideOnce = async (text) => {
                const content = `\`\`\`\n${text}\n\`\`\``;
                const ch = await getTextChannelFast(repClient, message.channel.id);
                if (ch) await ch.send(content).catch(() => {});
            };

            if (command === "gaeum") {
                clearAllRelayTimers();
                clearAllDmTasks();
                for (const key in state.sfTargets) {
                    delete state.sfTargets[key];
                }

                await sendGuideOnce("[-] 모든 도배, 장애타 및 테러를 즉시 중지합니다.");
                return;
            }

            if (state.sfTargets[message.channel.id] === userId && !hasPrefix) {
                const randomCode = getRandomSixDigit();
                const contentToMimic = `${message.content}\n-# 코린이 근성 이긴 횟수 < (${randomCode})`;
                await Promise.allSettled(
                    clients.map(async ({ client: cli }) => {
                        const ch = await getTextChannelFast(cli, message.channel.id);
                        if (ch) await ch.send(contentToMimic).catch(() => {});
                    })
                );
                return;
            }

            const allowWithoutPrefix = ["iya", "iyas", "v", "vs", "b", "unji", "gaeum", "tt", "ty", "nomu", "ta"];
            if (!hasPrefix && !allowWithoutPrefix.includes(command)) return;

            if (command === "ta") {
                if (clients.length === 0) {
                    await sendGuideOnce("[-] 등록된 봇 토큰이 없습니다.");
                    return;
                }

                const lines = clients.map(({ token: tok, client: cli }) => {
                    const statusText = (cli && cli.isReady() && cli.user) ? "활성" : "비활성";
                    return `${maskToken(tok)} (${statusText})`;
                });

                await sendGuideOnce(`[ 토큰 상태 목록 (${clients.length}개) ]\n${lines.join("\n")}`);
                return;
            }

            if (command === "b") {
                const randomKey = generateLicenseKey();
                const p = state.prefix;
                const helpText = [
                    "︻デ═一 L I U X E S E",
                    "----------------------------------------",
                    `1. ${p}nomu | 원본 근성 도배 시작`,
                    `2. ${p}tt [내용] | 지정한 내용 도배`,
                    `3. ${p}ty [앞말] | 장애타 도배 시작 (tt.txt 랜덤)`,
                    `4. ${p}unji [속도/생략시 2~3초랜덤] | 릴레이 간격 설정`,
                    `5. ${p}gaeum | 도배 및 테러 즉시 중지`,
                    `6. ${p}ya [새접두사] | 접두사 변경`,
                    `7. ${p}jm | 상태메시지 변경`,
                    `8. ${p}ddak @멘션 | 고스트핑`,
                    `9. ${p}ssib | 접속 상태 변경`,
                    `10. ${p}ss @멘션/ID | 봇 DM 테러`,
                    `11. ${p}sss | DM 테러 중지`,
                    `12. ${p}sf @멘션 | 유저 말 따라하기`,
                    `13. ${p}k | 메시지 청소`,
                    `14. ${p}hs 1~100 | DM 테러 속도 조절`,
                    `15. ${p}hyun [@멘션/ID] | 관리자 추가`,
                    `16. ${p}no [@멘션/ID] | 관리자 권한 박탈`,
                    `17. ${p}mu | 관리자 목록 확인`,
                    `18. ${p}v [채널ID] | 음성채널 입장/퇴장`,
                    `19. ${p}iya [이모지] | 오토 리액션 설정`,
                    `20. ${p}iyas | 오토 리액션 중지`,
                    `21. ${p}ta | 토큰 활성 상태 확인`,
                    `22. ${p}vs | 음성채널 퇴장`,
                    "----------------------------------------",
                    "made in heaven",
                    `라이센스 코드 : ${randomKey}`
                ].join("\n");

                await sendGuideOnce(helpText);
                return;
            }

            const startImmortalRelay = async (guideText, channelId, getContentFunc, options = {}) => {
                const { showTyping = false } = options;
                clearAllRelayTimers();
                const currentGen = state.relayGeneration;
                state.isRelaying = true;

                await sendGuideOnce(guideText);
                if (!state.isRelaying || currentGen !== state.relayGeneration) return;

                clients.forEach(({ client: cli }, bIdx) => {
                    let typingKeepAlive = null;

                    const stopTypingKeepAlive = () => {
                        if (typingKeepAlive) {
                            clearInterval(typingKeepAlive);
                            typingKeepAlive = null;
                        }
                    };

                    const startTypingKeepAlive = (delayMs) => {
                        stopTypingKeepAlive();
                        if (!showTyping) return;

                        getTextChannelFast(cli, channelId)
                            .then((ch) => {
                                if (ch && typeof ch.sendTyping === 'function' && state.isRelaying && currentGen === state.relayGeneration) {
                                    ch.sendTyping().catch(() => {});
                                }
                            })
                            .catch(() => {});

                        if (delayMs > 7000) {
                            typingKeepAlive = setInterval(() => {
                                if (!state.isRelaying || currentGen !== state.relayGeneration) {
                                    stopTypingKeepAlive();
                                    return;
                                }
                                getTextChannelFast(cli, channelId)
                                    .then((ch) => {
                                        if (ch && typeof ch.sendTyping === 'function') {
                                            ch.sendTyping().catch(() => {});
                                        }
                                    })
                                    .catch(() => {});
                            }, 7000);
                            state.relayTimers.push(typingKeepAlive);
                        }
                    };

                    const runBotLoop = async () => {
                        stopTypingKeepAlive();
                        if (!state.isRelaying || currentGen !== state.relayGeneration) return;

                        try {
                            const ch = await getTextChannelFast(cli, channelId);
                            if (ch && state.isRelaying && currentGen === state.relayGeneration) {
                                await ch.send(getContentFunc()).catch(() => {});
                            }
                        } catch (err) {}

                        if (!state.isRelaying || currentGen !== state.relayGeneration) return;
                        const nextDelay = getNextRelayDelayMs();
                        startTypingKeepAlive(nextDelay);

                        const timer = setTimeout(runBotLoop, nextDelay);
                        state.relayTimers.push(timer);
                    };

                    const startDelay = bIdx * 10;
                    startTypingKeepAlive(startDelay);
                    const initTimer = setTimeout(runBotLoop, startDelay);
                    state.relayTimers.push(initTimer);
                });
            };

            if (command === "ya") {
                const newPrefix = args[0];
                if (!newPrefix) {
                    await sendGuideOnce(`[-] 현재 설정된 접두사는 \`${state.prefix}\` 입니다. 변경할 접두사를 입력해주세요 (예: ${state.prefix}ya !)`);
                    return;
                }
                state.prefix = newPrefix;
                savePrefix(newPrefix);
                await sendGuideOnce(`[+] 접두사가 성공적으로 변경되어 영구 저장되었습니다. 앞으로 \`${newPrefix}\`를 사용하세요.`);
                return;
            }

            if (command === "iya") {
                const emoji = args[0];
                if (!emoji) {
                    await sendGuideOnce(`[-] 설정할 이모지를 입력해주세요. (예: ${state.prefix}iya 👍)`);
                    return;
                }
                state.autoReaction = emoji;
                await sendGuideOnce(`[+] 오토 리액션이 설정되었습니다: ${emoji}`);
                return;
            }

            if (command === "iyas") {
                state.autoReaction = null;
                await sendGuideOnce("[-] 오토 리액션이 중지(해제)되었습니다.");
                return;
            }

            if (command === "hyun") {
                const targetUser = message.mentions?.users?.first() || args[0];
                const targetId = typeof targetUser === 'string' ? targetUser.replace(/<@!?>/g, '') : targetUser?.id;

                if (!targetId) {
                    await sendGuideOnce("[-] 추가할 유저의 멘션이나 ID를 정확히 입력해주세요.");
                    return;
                }
                if (adminList.includes(targetId)) {
                    await sendGuideOnce("[-] 이미 관리자 권한을 가진 유저입니다.");
                    return;
                }
                adminList.push(targetId);
                await sendGuideOnce(`[+] 새로운 관리자가 추가되었습니다. (ID: ${targetId})`);
                return;
            }

            if (command === "no") {
                const targetUser = message.mentions?.users?.first() || args[0];
                const targetId = typeof targetUser === 'string' ? targetUser.replace(/<@!?>/g, '') : targetUser?.id;

                if (!targetId) {
                    await sendGuideOnce("[-] 권한을 박탈할 관리자의 멘션이나 ID를 정확히 입력해주세요.");
                    return;
                }
                if (adminList.length <= 1) {
                    await sendGuideOnce("[-] 마지막 남은 관리자는 제거할 수 없습니다.");
                    return;
                }
                const indexNum = adminList.indexOf(targetId);
                if (indexNum === -1) {
                    await sendGuideOnce("[-] 목록에 존재하지 않는 관리자입니다.");
                    return;
                }
                adminList.splice(indexNum, 1);
                await sendGuideOnce(`[-] 해당 유저의 관리자 권한이 박탈되었습니다. (ID: ${targetId})`);
                return;
            }

            if (command === "mu") {
                if (adminList.length === 0) {
                    await sendGuideOnce("[-] 현재 등록된 관리자가 없습니다.");
                    return;
                }
                const listText = adminList.map((id, idx) => `${idx + 1}. <@${id}> (${id})`).join("\n");
                await sendGuideOnce(`[ 등록된 관리자 목록 ]\n${listText}`);
                return;
            }

            if (command === "sss") {
                clearAllDmTasks();
                await sendGuideOnce("[-] DM 테러를 중지합니다.");
                return;
            }

            if (command === "sf") {
                const targetUser = message.mentions?.users?.first();
                if (!targetUser) {
                    if (state.sfTargets[message.channel.id]) {
                        delete state.sfTargets[message.channel.id];
                        await sendGuideOnce("[-] 말 따라하기(sf) 기능이 해제되었습니다.");
                    } else {
                        await sendGuideOnce(`[-] 따라하게 할 유저를 멘션해주세요. (예: ${state.prefix}sf @유저)`);
                    }
                    return;
                }
                state.sfTargets[message.channel.id] = targetUser.id;
                await sendGuideOnce(`[+] ${targetUser.tag}님의 말을 따라하기 시작합니다.`);
                return;
            }

            if (command === "nomu") {
                const baseGeunseong = "A\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n# 코린찬양해라애미뒤진새기들아 \n@everyone\nhttps://cdn.discordapp.com/attachments/1572902260193624136/1572909824201724016/2.gif?ex=6b0015ed&is=6afec46d&hm=776e4cebcb779e184725b91027b9f35b688e0153d22ec5706804cb45a1a9db8c&";

                await startImmortalRelay(
                    `[+] ${clients.length}개 봇 근성 도배 시작.`,
                    message.channel.id,
                    () => `${baseGeunseong}\n-# 코린이 근성 이긴 횟수 < (${getRandomSixDigit()})`
                );
                return;
            }

            if (command === "tt") {
                const startIdx = (hasPrefix ? currentPrefix.length : 0) +
                    message.content.slice(hasPrefix ? currentPrefix.length : 0).trimStart().indexOf(rawCommand) +
                    rawCommand.length;
                const rawContent = message.content.slice(startIdx).trim();

                if (!rawContent) {
                    await sendGuideOnce(`[-] 지정할 내용을 입력해주세요. (예: ${state.prefix}tt 메시지)`);
                    return;
                }

                await startImmortalRelay(
                    `[+] ${clients.length}개 봇 지정 도배 시작.`,
                    message.channel.id,
                    () => `${rawContent}\n-# 코린이 근성 이긴 횟수 < (${getRandomSixDigit()})`
                );
                return;
            }

            if (command === "ty") {
                const prefixSpeech = param ? `${param} ` : "";
                await startImmortalRelay(
                    `[+] tt.txt 랜덤 장애타 도배 시작.`,
                    message.channel.id,
                    () => `${prefixSpeech}${getRandomTtWord()}`,
                    { showTyping: true }
                );
                return;
            }

            if (command === "unji") {
                if (!args[0]) {
                    state.relayRandomRange = { minMs: 2000, maxMs: 3000 };
                    await sendGuideOnce("[-] 초고속 모드 종료! 이제 2~3초 사이 랜덤 간격(소수점 랜덤)으로 메시지를 보냅니다.");
                    return;
                }

                const rawNum = parseFloat(args[0]);
                if (isNaN(rawNum) || rawNum <= 0) {
                    state.relayInterval = 100;
                    state.relayRandomRange = null;
                    await sendGuideOnce("[+] 최고 속도 모드(0.1초 / 100ms)로 설정되었습니다.");
                    return;
                }

                const intervalMs = rawNum < 10
                    ? Math.max(10, rawNum * 1000)
                    : Math.min(60000, Math.max(10, rawNum));

                state.relayRandomRange = null;
                state.relayInterval = intervalMs;
                await sendGuideOnce(`[+] 속도 모드가 ${(intervalMs / 1000).toFixed(3)}초(${intervalMs}ms)로 설정되었습니다.`);
                return;
            }

            if (command === "v") {
                const guildId = message.guild?.id;
                if (!guildId || state.isVoiceBusy) return;

                let targetChannelId = args[0]?.replace(/[<#>]/g, '');

                if (!targetChannelId) {
                    targetChannelId = message.member?.voice?.channelId || null;
                    if (!targetChannelId) {
                        const member = await message.guild.members.fetch(message.author.id).catch(() => null);
                        targetChannelId = member?.voice?.channelId || null;
                    }
                }

                if (!targetChannelId) {
                    leaveAllVoiceChannels(guildId);
                    await sendGuideOnce("[-] 음성 채널 퇴장을 요청했습니다.");
                    return;
                }

                state.isVoiceBusy = true;
                let success = 0;
                let voiceChannelName = targetChannelId;

                try {
                    for (let i = 0; i < clients.length; i++) {
                        const { client: cli } = clients[i];
                        try {
                            if (!cli || !cli.isReady() || !cli.user) continue;

                            const guild = cli.guilds.cache.get(guildId) || await cli.guilds.fetch(guildId);
                            const voiceChannel = guild.channels.cache.get(targetChannelId) || await guild.channels.fetch(targetChannelId);

                            if (!voiceChannel || !voiceChannel.isVoiceBased()) {
                                continue;
                            }
                            voiceChannelName = voiceChannel.name || targetChannelId;

                            if (i > 0) {
                                await sleep(300);
                            }

                            const group = `bot_${cli.user.id}`;
                            const oldGroupConn = getVoiceConnection(guildId, group);
                            if (oldGroupConn) oldGroupConn.destroy();
                            const oldDefaultConn = getVoiceConnection(guildId, cli.user.id);
                            if (oldDefaultConn) oldDefaultConn.destroy();

                            const connection = joinVoiceChannel({
                                channelId: voiceChannel.id,
                                guildId: guild.id,
                                adapterCreator: guild.voiceAdapterCreator,
                                selfDeaf: false,
                                selfMute: false,
                                group
                            });

                            connection.on(VoiceConnectionStatus.Ready, () => {
                                console.log(`[VOICE READY] #${i + 1} (${voiceChannelName})`);
                            });

                            connection.on('error', (err) => {
                                console.error(`[VOICE ERR #${i + 1}]`, err.message);
                            });

                            success++;
                        } catch (err) {
                            console.error(`[VOICE JOIN #${i + 1}]`, err.message);
                        }
                    }
                } finally {
                    state.isVoiceBusy = false;
                }

                await sendGuideOnce(`[+] ${voiceChannelName} 채널에 0.3초 간격 순차 접속 완료: ${success}/${clients.length}`);
                return;
            }

            if (command === "vs") {
                const guildId = message.guild?.id;
                if (!guildId) return;

                leaveAllVoiceChannels(guildId);
                await sendGuideOnce("[-] 음성 채널에서 퇴장했습니다.");
                return;
            }

            if (command === "jm") {
                if (!param) return;
                for (const { client: cli } of clients) {
                    try {
                        if (cli.user) cli.user.setPresence({ activities: [{ name: param, type: 0 }] });
                    } catch (err) {}
                }
                await sendGuideOnce("[+] 상태메시지가 변경되었습니다.");
                return;
            }

            if (command === "ddak") {
                const target = message.mentions?.users?.first();
                if (!target) return;
                try {
                    await message.delete().catch(() => {});
                    const ch = await getTextChannelFast(repClient, message.channel.id);
                    if (ch) {
                        const sent = await ch.send(`<@${target.id}>`);
                        setTimeout(() => { sent.delete().catch(() => {}); }, 150);
                    }
                } catch (err) {}
                return;
            }

            if (command === "ssib") {
                const statusType = args[0]?.toLowerCase();
                if (['online', 'idle', 'dnd', 'invisible'].includes(statusType)) {
                    for (const { client: cli } of clients) {
                        try {
                            if (cli.user) cli.user.setPresence({ status: statusType });
                        } catch (err) {}
                    }
                    await sendGuideOnce(`[+] 접속 상태가 ${statusType}(으)로 변경되었습니다.`);
                }
                return;
            }

            if (command === "ss") {
                let targetUser = message.mentions?.users?.first();
                if (!targetUser && args[0]) {
                    const rawId = args[0].replace(/<@!?>/g, '');
                    if (/^\d{17,19}$/.test(rawId)) {
                        targetUser = await repClient.users.fetch(rawId).catch(() => null);
                    }
                }

                if (!targetUser) {
                    await sendGuideOnce("[-] 테러할 유저의 멘션이나 올바른 ID를 입력해주세요.");
                    return;
                }

                const targetId = targetUser.id;
                if (state.dmTasks[targetId]) {
                    if (state.dmTasks[targetId].timer) clearTimeout(state.dmTasks[targetId].timer);
                    delete state.dmTasks[targetId];
                }

                await sendGuideOnce(`[+] ${targetUser.tag || targetId}님에게 DM 테러를 시작합니다.`);
                const spamContent = "A\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n\nA\n\n\n\n# 코린찬양해라애미뒤진새기들아 \n@everyone\nhttps://cdn.discordapp.com/attachments/1572902260193624136/1572909824201724016/2.gif?ex=6b0015ed&is=6afec46d&hm=776e4cebcb779e184725b91027b9f35b688e0153d22ec5706804cb45a1a9db8c&";

                const taskObj = { active: true, timer: null };
                state.dmTasks[targetId] = taskObj;

                const runDmTick = async () => {
                    if (!taskObj.active || !state.dmTasks[targetId]) return;
                    for (const { client: cli } of clients) {
                        if (!taskObj.active || !state.dmTasks[targetId]) break;
                        try {
                            if (!cli || !cli.isReady()) continue;
                            const u = await cli.users.fetch(targetId).catch(() => null);
                            if (u) await u.send(spamContent).catch(() => {});
                        } catch (err) {}
                    }
                    if (taskObj.active && state.dmTasks[targetId]) {
                        taskObj.timer = setTimeout(runDmTick, state.dmInterval);
                    }
                };

                taskObj.timer = setTimeout(runDmTick, 0);
                return;
            }

            if (command === "k") {
                const count = Math.min(100, Math.max(1, parseInt(args[0], 10) || 10));
                try {
                    const ch = await getTextChannelFast(repClient, message.channel.id);
                    if (ch) {
                        const fetched = await ch.messages.fetch({ limit: count });
                        for (const [, msg] of fetched) {
                            if (msg.deletable) await msg.delete().catch(() => {});
                        }
                    }
                } catch (err) {}
                return;
            }

            if (command === "hs") {
                const speed = parseInt(args[0], 10);
                if (isNaN(speed) || speed < 1 || speed > 100) {
                    await sendGuideOnce(`[-] 1~100 사이 숫자를 입력해주세요. (예: ${state.prefix}hs 50)`);
                    return;
                }
                state.dmInterval = Math.max(50, Math.round(1000 / speed));
                await sendGuideOnce(`[+] DM 테러 속도가 ${speed} (간격 ${state.dmInterval}ms)로 설정되었습니다.`);
                return;
            }

        } catch (err) {
            console.error('[MSG_ERR]', err.message);
        }
    });

    client.on('error', (err) => {
        console.error(`[CLIENT_ERR #${index + 1}]`, err.message);
    });

    client.login(token).catch((err) => {
        console.error(`[LOGIN_FAIL #${index + 1}]`, err.message);
    });
});