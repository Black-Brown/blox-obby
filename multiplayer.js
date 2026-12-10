const multiplayer = (() => {
    const projectUrl = 'https://popgjchyjeaewwzimaut.supabase.co';
    const publicKey = 'sb_publishable_STJHlLKQvk6WPXA0BTzdGA_nEWiD1JA';
    const players = new Map();
    const readyPlayers = new Set();
    let roomMembers = [];
    const timeout = 5000;
    let channel;
    let id;
    let playerName;
    let connected = false;
    let lastSend = -Infinity;
    let lastReady;

    function displayName(name, playerId) {
        const trimmed = typeof name === 'string' ? name.trim().slice(0, 20) : '';
        return trimmed || 'Jugador ' + playerId.slice(0, 6).toUpperCase();
    }

    function receive({ payload }) {
        if (!connected || !payload || typeof payload.id !== 'string' || payload.id === id) return;
        const { x, y, z, yaw, walkCycle, skin, shirt, pants, accessory } = payload;
        if (![x, y, z, yaw, walkCycle].every(n => Number.isFinite(n) && Math.abs(n) < 1000000)) return;
        if (![skin, shirt, pants].every(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) return;
        const name = displayName(payload.name, payload.id);
        if (payload.readyForInferno === true) readyPlayers.add(payload.id);
        else readyPlayers.delete(payload.id);
        const target = { x, y, z, yaw, walkCycle, skin, shirt, pants, name, inInferno: payload.inInferno === true,
            accessory: typeof accessory === 'string' ? accessory : '' };
        const existing = players.get(payload.id);
        const avatar = existing?.avatar ?? { ...target };
        if (Math.hypot(avatar.x - x, avatar.y - y, avatar.z - z) > 6) Object.assign(avatar, target);
        players.set(payload.id, { avatar, target, seen: performance.now() });
    }

    async function join(room, name, setStatus, onChat, chained) {
        const roomLabel = (chained ? 'Encadenados · ' : 'Sala ') + room;
        setStatus('Conectando · ' + roomLabel + '…');
        try {
            const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.91.0/+esm');
            const client = createClient(projectUrl, publicKey, {
                auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
            });
            id = crypto.randomUUID();
            playerName = displayName(name, id);
            const roomChannel = client.channel((chained ? 'obby-chain:' : 'obby:') + room, {
                config: { presence: { key: id } }
            });
            channel = roomChannel;
            roomChannel
                .on('broadcast', { event: 'move' }, receive)
                .on('broadcast', { event: 'chat' }, ({ payload }) => {
                    if (!connected || typeof payload?.id !== 'string' || payload.id === id ||
                        !/^[a-f0-9-]{36}$/i.test(payload.id) || typeof payload.text !== 'string' ||
                        payload.text.length > 140 || !payload.text.trim()) return;
                    onChat(displayName(payload.name, payload.id), payload.text.trim());
                })
                .on('presence', { event: 'sync' }, () => {
                    roomMembers = Object.keys(roomChannel.presenceState()).sort();
                    for (const key of readyPlayers) {
                        if (!roomMembers.includes(key)) readyPlayers.delete(key);
                    }
                })
                .on('presence', { event: 'leave' }, ({ key }) => players.delete(key))
                .subscribe(status => {
                    connected = status === 'SUBSCRIBED';
                    if (connected) {
                        lastSend = -Infinity;
                        setStatus(roomLabel);
                        void roomChannel.track({ online: true });
                    } else {
                        players.clear();
                        readyPlayers.clear();
                        roomMembers = [];
                        setStatus(roomLabel + ' · sin conexión');
                    }
                });
        } catch {
            setStatus('Sala ' + room + ' · no se pudo conectar');
        }
    }

    async function sendChat(text) {
        if (!connected || !text || text.length > 140) return false;
        try {
            return await channel.send({ type: 'broadcast', event: 'chat', payload: { id, name: playerName, text } }) === 'ok';
        } catch {
            return false;
        }
    }

    function portalProgress(localReady) {
        if (!connected || !roomMembers.includes(id)) return null;
        const ready = roomMembers.filter(key => key === id ? localReady : readyPlayers.has(key)).length;
        return { ready, total: roomMembers.length, open: ready === roomMembers.length };
    }

    function chainLinks(player, inInferno) {
        const participants = roomMembers.filter(key => key === id || players.get(key)?.target.inInferno === inInferno);
        const links = [];
        for (let i = 1; i < participants.length; i++) {
            const endpoints = [participants[i - 1], participants[i]].map(key => key === id ? player : players.get(key).avatar);
            links.push(endpoints);
        }
        return links;
    }

    function tick(player, now, dt, readyForInferno, inInferno) {
        if (!connected) return;
        if (readyForInferno !== lastReady || now - lastSend >= 125) {
            lastSend = now;
            lastReady = readyForInferno;
            const { x, y, z, yaw, walkCycle, skin, shirt, pants, accessory } = player;
            void channel.send({
                type: 'broadcast',
                event: 'move',
                payload: { id, name: playerName, x, y, z, yaw, walkCycle, skin, shirt, pants, accessory, readyForInferno, inInferno }
            });
        }
        const blend = 1 - Math.exp(-18 * dt);
        for (const [key, { avatar, target, seen }] of players) {
            if (now - seen > timeout) {
                players.delete(key);
                continue;
            }
            for (const axis of ['x', 'y', 'z']) avatar[axis] += (target[axis] - avatar[axis]) * blend;
            const angle = target.yaw - avatar.yaw;
            avatar.yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * blend;
            const { walkCycle, skin, shirt, pants, accessory, name } = target;
            Object.assign(avatar, { walkCycle, skin, shirt, pants, accessory, name });
        }
    }

    return { join, tick, players, sendChat, portalProgress, chainLinks };
})();
