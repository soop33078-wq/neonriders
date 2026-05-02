import { io } from 'socket.io-client';
import './style.css';

// DOM Elements
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
let cw = canvas.width = window.innerWidth;
let ch = canvas.height = window.innerHeight;

const mCanvas = document.getElementById('minimapCanvas');
const mCtx = mCanvas.getContext('2d');

const lobbyScreen = document.getElementById('lobby-screen');
const paintScreen = document.getElementById('paint-screen');
const uiLayer = document.getElementById('ui-layer');
const statusMsg = document.getElementById('matchmaking-status');

const weaponDisplay = document.getElementById('weapon-display');
const overheatBar = document.getElementById('overheat-bar');
const shieldBar = document.getElementById('shield-bar-in');
const healthBar = document.getElementById('health-bar-in');
const shieldNum = document.getElementById('shield-num');
const healthNum = document.getElementById('health-num');
const playerCountDisp = document.getElementById('player-count');
const victoryScreen = document.getElementById('victory-screen');
const victoryText = document.getElementById('victory-text');
const endRankDisp = document.getElementById('end-rank');
const endKillsDisp = document.getElementById('end-kills');
const endTimeDisp = document.getElementById('end-time');
const btnReturn = document.getElementById('btn-return');

let kills = 0;
let matchStartTime = 0;

btnReturn.addEventListener('click', () => {
    if (isOnline) {
        location.reload();
    } else {
        victoryScreen.style.display = 'none';
        lobbyScreen.classList.add('active');
        uiLayer.style.display = 'none';
        gameActive = false;
    }
});

function showEndScreen(win) {
    gameActive = false;
    victoryScreen.style.display = 'flex';
    
    // Award Trophies on Win
    if (win) {
        trophies++;
        saveState();
    }
    // Placement
    const aliveBots = localBots.filter(b => b.hp > 0).length;
    const rank = win ? 1 : aliveBots + 1;
    endRankDisp.innerText = `#${rank}`;
    
    // Kills
    endKillsDisp.innerText = kills;
    
    // Time
    const duration = Math.floor((Date.now() - matchStartTime) / 1000);
    const mins = Math.floor(duration / 60);
    const secs = duration % 60;
    endTimeDisp.innerText = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    
    // Text
    if (win) {
        victoryText.innerText = "VICTORY!";
        victoryText.style.color = "var(--neon-gold)";
    } else {
        victoryText.innerText = "GAME OVER";
        victoryText.style.color = "red";
    }
}

// Resize
window.addEventListener('resize', () => {
    cw = canvas.width = window.innerWidth;
    ch = canvas.height = window.innerHeight;
});

// Map Boundaries Setup
let MAP_W = 4000;
let MAP_H = 4000;
let isArenaMode = false;

// Socket & Multiplayer Setup
let socket = null;
let isOnline = false;
let gameActive = false;
let obstacles = []; // Server generated

// Custom Skin System
let mySkinDataUrl = localStorage.getItem('customSkin') || null;
let mySkinImg = new Image();
if (mySkinDataUrl) mySkinImg.src = mySkinDataUrl;

// Player & Enemies
const player = {
    x: MAP_W / 2, y: MAP_H / 2, vx: 0, vy: 0,
    radius: 15, friction: 0.985,
    heat: 0, maxHeat: 100, overheated: false, lastShot: 0,
    hp: 100, shield: 100, isDead: false
};
const remotePlayers = {};
const localBots = []; // For Offline Bot Mode

// Game Systems
const particles = [];
const projectiles = [];
const mouse = { x: cw / 2, y: ch / 2, down: false };
let voidRadius = Math.max(MAP_W, MAP_H);
const voidShrinkRate = 0.3;
let bannedWeapons = [];

const WEAPONS = [
    { name: 'Plasma Pistol', recoil: 4, fireRate: 250, heatCost: 15, color: '#00ffff', damage: 20 },
    { name: 'Kinetic Shotgun', recoil: 15, fireRate: 800, heatCost: 35, color: '#ff8800', damage: 15 },
    { name: 'Railgun Sniper', recoil: 12, fireRate: 1500, heatCost: 50, color: '#ffff00', stopsMomentum: true, damage: 999 },
    { name: 'Gravitational SMG', recoil: 1.5, fireRate: 80, heatCost: 5, color: '#00ffaa', damage: 8 },
    { name: 'Force Launcher', recoil: -8, fireRate: 1000, heatCost: 30, color: '#ff00ff', damage: 40 },
];
let weaponsIdx = 0;

window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
window.addEventListener('mousedown', (e) => { if(e.target.tagName !== 'BUTTON') mouse.down = true; });
window.addEventListener('mouseup', () => { mouse.down = false; });
window.addEventListener('wheel', (e) => {
    if (!gameActive) return;
    let newIdx = weaponsIdx;
    do {
        newIdx = e.deltaY > 0 ? (newIdx + 1) % WEAPONS.length : (newIdx - 1 + WEAPONS.length) % WEAPONS.length;
    } while(bannedWeapons.includes(newIdx));
    weaponsIdx = newIdx;
    updateWeaponUI();
});
window.addEventListener('keydown', (e) => {
    if (!gameActive) return;
    if (e.key >= '1' && e.key <= '5') { 
        const newIdx = parseInt(e.key) - 1; 
        if (!bannedWeapons.includes(newIdx)) {
            weaponsIdx = newIdx; 
            updateWeaponUI(); 
        }
    }
});

// SHOP & PERSISTENCE
let trophies = parseInt(localStorage.getItem('nv_trophies')) || 0;
let rawInv = {};
try { rawInv = JSON.parse(localStorage.getItem('nv_inventory')) || {}; } catch(e) { rawInv = {}; }
let inventory = { 
    bandage: rawInv.bandage || 0, 
    shield: rawInv.shield || 0 
};

function saveState() {
    localStorage.setItem('nv_trophies', trophies);
    localStorage.setItem('nv_inventory', JSON.stringify(inventory));
    
    const countEl = document.getElementById('trophy-count');
    const shopCountEl = document.getElementById('shop-trophy-count');
    if (countEl) countEl.innerText = trophies;
    if (shopCountEl) shopCountEl.innerText = trophies;
}

const shopScreen = document.getElementById('shop-screen');
document.getElementById('btn-shop').addEventListener('click', () => { shopScreen.classList.add('active'); saveState(); });
document.getElementById('btn-shop-back').addEventListener('click', () => shopScreen.classList.remove('active'));

document.querySelectorAll('.buy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const item = btn.getAttribute('data-item');
        if (trophies >= 1) {
            trophies--;
            inventory[item]++;
            saveState();
            alert(`Purchased ${item}!`);
            updateWeaponUI();
        } else {
            alert("Not enough trophies! Win a match to earn more.");
        }
    });
});

function updateWeaponUI() {
    const hotbar = document.getElementById('weapon-hotbar');
    if (!hotbar) return;
    
    hotbar.innerHTML = ''; // Rebuild for simplicity
    const weaponIcons = ['🔫', '💥', '⚡', '🔥', '🚀'];
    
    // Weapons 1-5
    WEAPONS.forEach((w, i) => {
        const slot = document.createElement('div');
        slot.className = 'hotbar-slot';
        slot.setAttribute('data-key', i + 1);
        
        if (bannedWeapons.includes(i)) {
            slot.style.opacity = '0.3';
            slot.innerHTML = `<span>❌</span>`;
        } else {
            if (i === weaponsIdx) {
                slot.classList.add('active');
                slot.style.setProperty('--active-color', w.color);
            }
            slot.innerHTML = `<span>${weaponIcons[i]}</span>`;
        }
        hotbar.appendChild(slot);
    });

    // Items 6-7
    const items = [
        { type: 'bandage', icon: '🩹', count: inventory.bandage, key: 6 },
        { type: 'shield', icon: '🛡️', count: inventory.shield, key: 7 }
    ];

    items.forEach(item => {
        const slot = document.createElement('div');
        slot.className = 'hotbar-slot';
        slot.setAttribute('data-key', item.key);
        slot.innerHTML = `<span>${item.icon}</span> <div class="item-count">${item.count}</div>`;
        if (item.count === 0) slot.style.opacity = '0.3';
        hotbar.appendChild(slot);
    });
}

function useItem(type) {
    if (inventory[type] <= 0) return;
    inventory[type]--;
    if (type === 'bandage') player.hp = Math.min(100, player.hp + 25);
    if (type === 'shield') player.shield = Math.min(100, player.shield + 25);
    saveState();
    updateWeaponUI();
    createSpark(player.x, player.y, 0, 0, type === 'bandage' ? '#00ff00' : '#00aaff');
}

window.addEventListener('keydown', (e) => {
    if (!gameActive) return;
    if (e.key === '6') useItem('bandage');
    if (e.key === '7') useItem('shield');
});

saveState();
updateWeaponUI();

// LOBBY
document.getElementById('btn-solo').addEventListener('click', () => startGame(false, true));

document.getElementById('btn-duos').addEventListener('click', () => {
    if(!socket) initSocket();
    statusMsg.innerText = "Connecting to Server...";
    
    const join = () => {
        socket.emit('set_skin', mySkinDataUrl); 
        socket.emit('matchmake', { mode: 'br' });
    };
    
    if (socket.connected) {
        join();
    } else {
        socket.once('connect', join);
    }
});

document.getElementById('btn-1v1').addEventListener('click', () => {
    if(!socket) initSocket();
    statusMsg.innerText = "Connecting to Server...";
    
    const join = () => {
        socket.emit('set_skin', mySkinDataUrl); 
        socket.emit('matchmake', { mode: 'arena' });
    };
    
    if (socket.connected) {
        join();
    } else {
        socket.once('connect', join);
    }
});



document.getElementById('btn-paint').addEventListener('click', () => { lobbyScreen.classList.remove('active'); paintScreen.classList.add('active'); });

// Paint Canvas
const pCanvas = document.getElementById('paintCanvas');
const pCtx = pCanvas.getContext('2d');
let drawing = false;

if (mySkinImg.complete && mySkinDataUrl) pCtx.drawImage(mySkinImg, 0, 0, 100, 100);
pCanvas.addEventListener('mousedown', () => drawing = true);
pCanvas.addEventListener('mouseup', () => drawing = false);
pCanvas.addEventListener('mouseleave', () => drawing = false);
pCanvas.addEventListener('mousemove', (e) => {
    if (!drawing) return;
    const rect = pCanvas.getBoundingClientRect();
    pCtx.fillStyle = document.getElementById('paint-color').value;
    pCtx.fillRect(Math.floor((e.clientX - rect.left)*(pCanvas.width/rect.width)/10)*10, 
                  Math.floor((e.clientY - rect.top)*(pCanvas.height/rect.height)/10)*10, 10, 10);
});

document.getElementById('btn-clear-paint').addEventListener('click', () => pCtx.clearRect(0,0,100,100));
document.getElementById('btn-save-paint').addEventListener('click', () => {
    mySkinDataUrl = pCanvas.toDataURL('image/png'); localStorage.setItem('customSkin', mySkinDataUrl);
    mySkinImg.src = mySkinDataUrl; paintScreen.classList.remove('active'); lobbyScreen.classList.add('active');
});

// NETWORKING
function initSocket() {
    socket = io();
    socket.on('waiting_in_queue', () => { statusMsg.innerText = "Searching for matchmaking..."; });
    socket.on('match_found', (data) => {
        statusMsg.innerText = "Match Found! Ban Phase...";
        isOnline = true;
        obstacles = data.mapData.obstacles || []; // Inject server map
        MAP_W = data.mapData.width || 4000;
        MAP_H = data.mapData.height || 4000;
        isArenaMode = data.mapData.isArena || false;
        
        let enemySkinImg = null;
        if (data.enemySkin) { enemySkinImg = new Image(); enemySkinImg.src = data.enemySkin; }

        remotePlayers[data.enemyId] = { id: data.enemyId, x: MAP_W/2, y: MAP_H/2, hp: 100, shield: 100, skin: enemySkinImg };
        
        showBanPhase();
    });
    
    socket.on('wait_for_ban', () => {
        document.getElementById('ban-status').innerText = "Waiting for opponent...";
    });

    socket.on('start_match', (data) => {
        bannedWeapons = data.bannedWeapons || [];
        document.getElementById('ban-screen').style.display = 'none';
        startGame(true);
    });

    socket.on('enemy_update', (d) => {
        if(remotePlayers[d.id]) { Object.assign(remotePlayers[d.id], d); }
    });
    
    socket.on('take_damage', (amt) => takeDamage(amt));
    socket.on('obstacle_update', (d) => {
        const obs = obstacles.find(o => o.id === d.id);
        if(obs) obs.hp = d.hp;
    });

    socket.on('bots_update', (bots) => {
        bots.forEach(bot => {
            if (bot.hp > 0) {
                remotePlayers[bot.id] = { ...bot, skin: null, color: '#ff1111' };
            } else {
                delete remotePlayers[bot.id];
            }
        });
    });

    socket.on('enemy_disconnected', () => { alert("Enemy disconnected. You Win!"); location.reload(); });
}

function showBanPhase() {
    lobbyScreen.classList.remove('active');
    const banScreen = document.getElementById('ban-screen');
    banScreen.style.display = 'flex';
    document.getElementById('ban-status').innerText = "Select a weapon to ban";
    
    const grid = document.getElementById('ban-weapons-grid');
    grid.innerHTML = '';
    const weaponIcons = ['🔫', '💥', '⚡', '🔥', '🚀'];
    
    WEAPONS.forEach((w, i) => {
        const item = document.createElement('div');
        item.className = 'shop-item';
        item.style.borderColor = w.color;
        item.innerHTML = `
            <div class="item-icon">${weaponIcons[i]}</div>
            <h3 style="color: ${w.color}">${w.name}</h3>
            <button class="buy-btn" data-idx="${i}">BAN</button>
        `;
        grid.appendChild(item);
        
        item.querySelector('button').addEventListener('click', () => {
            if (document.getElementById('ban-status').innerText.includes("Waiting")) return;
            socket.emit('ban_weapon', i);
            document.getElementById('ban-status').innerText = "Waiting for opponent...";
            grid.querySelectorAll('button').forEach(b => b.style.display = 'none');
            item.style.opacity = '0.5';
            item.style.border = '2px solid red';
        });
    });
}

function findSafeSpawn() {
    let x = MAP_W/2, y = MAP_H/2, safe = false, attempts = 0;
    while (!safe && attempts < 100) {
        x = Math.random() * (MAP_W - 200) + 100;
        y = Math.random() * (MAP_H - 200) + 100;
        safe = true; attempts++;
        for (let obs of obstacles) {
            if (obs.type === 'blackhole' && Math.hypot(x - obs.x, y - obs.y) < obs.radius + 100) {
                safe = false; break;
            }
        }
    }
    // Final check for safety - never return NaN or undefined
    if (isNaN(x)) x = Math.random() * MAP_W;
    if (isNaN(y)) y = Math.random() * MAP_H;
    return { x, y };
}

function startGame(online, botMode = false) {
    isOnline = online; // FIX: Strictly reset online state
    lobbyScreen.classList.remove('active'); uiLayer.style.display = 'flex'; gameActive = true; updateWeaponUI();
    
    kills = 0; matchStartTime = Date.now();
    if (!online) {
        bannedWeapons = [];
        MAP_W = 4000;
        MAP_H = 4000;
        isArenaMode = false;
        obstacles = [];
        for(let i=0; i<2; i++) obstacles.push({ id: 'bh_'+i, type: 'blackhole', x: Math.random()*(MAP_W-1000)+500, y: Math.random()*(MAP_H-1000)+500, radius: 400 });
        for(let i=0; i<8; i++) obstacles.push({ id: 'ship_'+i, type: 'spaceship', x: Math.random()*(MAP_W-1000)+500, y: Math.random()*(MAP_H-1000)+500, radius: 80, hp: 300, maxHp: 300 });
        
        // Use safe spawn for player
        const pSpawn = findSafeSpawn();
        player.x = pSpawn.x; player.y = pSpawn.y;
    } else {
        const pSpawn = findSafeSpawn();
        player.x = pSpawn.x; player.y = pSpawn.y;
    }
    
    player.hp = 100; player.shield = 100; player.isDead = false; voidRadius = Math.max(MAP_W, MAP_H);

    weaponsIdx = 0;
    while(bannedWeapons.includes(weaponsIdx)) weaponsIdx++;
    updateWeaponUI();

    if (!online) {
        if (botMode) {
            localBots.length = 0;
            for(let i=0; i<23; i++) { // Limit to 23 bots + 1 player = 24
                const bSpawn = findSafeSpawn();
                localBots.push({
                    id: 'lbot_' + i,
                    x: bSpawn.x, y: bSpawn.y,
                    vx: (Math.random() - 0.5) * 5,
                    vy: (Math.random() - 0.5) * 5,
                    hp: 100, radius: 15,
                    lastShot: 0, 
                    weaponIdx: Math.floor(Math.random() * WEAPONS.length),
                    fireRate: 400 + Math.random() * 800,
                    accuracy: 0.8 + Math.random() * 0.2, // 1 is perfect, 0.8 is shaky
                    burstCount: 0,
                    burstLimit: 3 + Math.floor(Math.random() * 5),
                    nextActionTime: 0
                });
            }
        }
    }
}

// GAME LOGIC
function createSpark(x, y, vx, vy, color) {
    if (particles.length > 250) particles.shift(); // Slightly higher cap for more action
    for (let i = 0; i < 5; i++) {
        particles.push({
            x, y, vx: vx + (Math.random() - 0.5) * 5, vy: vy + (Math.random() - 0.5) * 5,
            size: 2 + Math.random() * 2, life: 1, decay: 0.03 + Math.random() * 0.04, color
        });
    }
}

function createImpact(x, y, pvx, pvy, color) {
    // VISCERAL IMPACT!
    if (particles.length > 250) particles.shift();
    for (let i = 0; i < 15; i++) {
        const ang = Math.atan2(pvy, pvx) + Math.PI + (Math.random()-0.5)*1.5;
        const speed = 5 + Math.random() * 8;
        particles.push({
            x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
            size: 2 + Math.random() * 4, life: 1, decay: 0.02 + Math.random() * 0.02, 
            color: Math.random() > 0.5 ? color : '#ff4400' // Mix weapon and damage color
        });
    }
}

function takeDamage(amt, bypassShield = false) {
    if (!bypassShield && player.shield > 0) {
        player.shield -= amt;
        if (player.shield < 0) { player.hp += player.shield; player.shield = 0; }
    } else { player.hp -= amt; }
    
    if (player.hp <= 0 && !player.isDead) { 
        player.hp = 0; 
        player.isDead = true; 
        createSpark(player.x, player.y, 0,0, '#ff0000');
    }
}

function shoot() {
    if (player.overheated || !gameActive || player.isDead) return;
    const weapon = WEAPONS[weaponsIdx] || WEAPONS[0]; // Extra safety
    if (Date.now() - player.lastShot < weapon.fireRate) return;
    
    if (player.heat + weapon.heatCost > player.maxHeat) { 
        player.overheated = true; 
        overheatBar.classList.add('overheated'); 
        return; 
    }
    
    player.heat += weapon.heatCost; 
    player.lastShot = Date.now();
    
    // Use Math.floor to ensure integers and absolute stability
    const cameraX = Math.floor(player.x - cw / 2);
    const cameraY = Math.floor(player.y - ch / 2);
    
    const worldMouseX = mouse.x + cameraX;
    const worldMouseY = mouse.y + cameraY;
    
    const dx = worldMouseX - player.x;
    const dy = worldMouseY - player.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;
    
    if (weapon.stopsMomentum) { 
        player.vx = 0; 
        player.vy = 0; 
    }
    
    player.vx -= nx * weapon.recoil; 
    player.vy -= ny * weapon.recoil;
    createSpark(player.x, player.y, nx * 2, ny * 2, weapon.color);
    
    const baseProj = { owner: 'me', damage: weapon.damage, x: player.x, y: player.y, color: weapon.color };

    if (weapon.name === 'Kinetic Shotgun') {
        for(let i = 0; i < 5; i++) {
            let ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 0.5;
            projectiles.push({ ...baseProj, vx: Math.cos(ang) * 15, vy: Math.sin(ang) * 15, size: 3, life: 60 });
        }
    } else if (weapon.name === 'Railgun Sniper') {
        projectiles.push({ ...baseProj, type: 'beam', x1: player.x, y1: player.y, x2: player.x + nx * 2000, y2: player.y + ny * 2000, life: 10, maxLife: 10 });
    } else {
        projectiles.push({ ...baseProj, vx: nx * 20, vy: ny * 20, size: 4, life: 100 });
    }
}

function update() {
    if(!gameActive) return;

    player.heat = Math.max(0, player.heat - (player.overheated ? 0.5 : 0.2));
    if (player.heat === 0) { player.overheated = false; overheatBar.classList.remove('overheated'); }
    overheatBar.style.width = `${(player.heat/player.maxHeat)*100}%`;
    
    shieldBar.style.width = `${player.shield}%`; shieldNum.innerText = Math.floor(Math.max(0, player.shield));
    healthBar.style.width = `${player.hp}%`; healthNum.innerText = Math.floor(Math.max(0, player.hp));

    if (mouse.down) shoot();
    
    if(!player.isDead) {
        player.x += player.vx; player.y += player.vy;
        player.vx *= player.friction; player.vy *= player.friction;
        
        // Physical Obstacles Interactions
        obstacles.forEach(obs => {
            const dx = obs.x - player.x, dy = obs.y - player.y;
            const dist = Math.hypot(dx,dy) || 1;
            
            if(obs.type === 'blackhole') {
                if (dist < obs.radius) {
                    const pull = (1 - (dist / obs.radius)) * 0.8;
                    player.vx += (dx/dist) * pull; player.vy += (dy/dist) * pull;
                }
                if (dist < 30) { createSpark(player.x, player.y, 0,0, '#8a2be2'); takeDamage(9999, true); }
            } else if(obs.type === 'spaceship' && obs.hp > 0) {
                if (dist < obs.radius + player.radius) {
                    const normalX = dx/dist, normalY = dy/dist;
                    const pLen = Math.hypot(player.vx, player.vy);
                    player.vx = -normalX * pLen * 0.8; player.vy = -normalY * pLen * 0.8;
                    player.x -= normalX * 5; player.y -= normalY * 5;
                    createSpark(player.x, player.y, player.vx, player.vy, '#fff');
                }
            }
        });
    }

    // UPDATE LOCAL BOTS
    localBots.forEach(bot => {
        if (bot.hp <= 0) return;
        
        // --- 1. SENSOR & TARGETING ---
        let target = null;
        let minDist = 2000; // Search radius

        // Check distance to player
        const distToPlayer = Math.hypot(player.x - bot.x, player.y - bot.y);
        if (!player.isDead && distToPlayer < minDist) {
            target = { x: player.x, y: player.y, id: 'me' };
            minDist = distToPlayer;
        }

        // Check distance to other bots (FFA mode)
        localBots.forEach(other => {
            if (other === bot || other.hp <= 0) return;
            const d = Math.hypot(other.x - bot.x, other.y - bot.y);
            if (d < minDist) {
                target = { x: other.x, y: other.y, id: other.id };
                minDist = d;
            }
        });

        // --- 2. MOVEMENT & BRAIN (RECOIL DRIVEN) ---
        if (target) {
            const dx = target.x - bot.x, dy = target.y - bot.y;
            const dist = Math.hypot(dx, dy) || 1;
            const nx = dx / dist, ny = dy / dist;
            const weapon = WEAPONS[bot.weaponIdx];

            // 1. RECOIL CHASE: If too far, "Pulse" backwards to boost toward target
            if (dist > 600 && Date.now() > bot.nextActionTime) {
                // To move TOWARD target, we "fire" small thrusts BACKWARDS
                const boostX = -nx, boostY = -ny;
                bot.vx -= boostX * weapon.recoil * 0.5;
                bot.vy -= boostY * weapon.recoil * 0.5;
                createSpark(bot.x, bot.y, boostX * 2, boostY * 2, weapon.color);
                
                bot.burstCount++;
                if (bot.burstCount > 3) {
                    bot.burstCount = 0;
                    bot.nextActionTime = Date.now() + 500 + Math.random()*500; // Delay between boosts
                }
            }

            // 2. COMBAT SHOOTING (Naturally pushes bot back via Recoil)
            if (dist < 1000 && Date.now() > bot.nextActionTime) {
                // Jitter (Human Inaccuracy)
                const error = (1 - bot.accuracy) * 0.4;
                const anx = nx + (Math.random()-0.5) * error;
                const any = ny + (Math.random()-0.5) * error;

                if (Date.now() - bot.lastShot > (bot.fireRate + weapon.fireRate)) {
                    bot.lastShot = Date.now();
                    
                    const baseProj = { owner: bot.id, damage: weapon.damage, x: bot.x, y: bot.y, color: weapon.color };
                    
                    if (weapon.name === 'Kinetic Shotgun') {
                        for(let i=0; i<4; i++) {
                            let ang = Math.atan2(any, anx) + (Math.random()-0.5) * 0.4;
                            projectiles.push({ ...baseProj, vx: Math.cos(ang)*15, vy: Math.sin(ang)*15, size: 3, life: 60 });
                        }
                    } else if (weapon.name === 'Railgun Sniper') {
                        projectiles.push({ ...baseProj, type: 'beam', x1: bot.x, y1: bot.y, x2: bot.x+anx*2000, y2: bot.y+any*2000, life: 10, maxLife: 10 });
                    } else {
                        projectiles.push({ ...baseProj, vx: anx*18, vy: any*18, size: 4, life: 100 });
                    }
                    
                    // RECOIL: This replaces magic "strafing/moving"
                    bot.vx -= anx * weapon.recoil; 
                    bot.vy -= any * weapon.recoil;
                    createSpark(bot.x, bot.y, anx * 2, any * 2, weapon.color);

                    // Burst Logic
                    bot.burstCount++;
                    if (bot.burstCount >= bot.burstLimit) {
                        bot.burstCount = 0;
                        bot.nextActionTime = Date.now() + 800 + Math.random()*1000;
                    }
                }
            }
        } else {
            // Idle Floating (Tiny recoil pulses)
            if (Math.random() < 0.02) { 
                const rx = Math.random()-0.5, ry = Math.random()-0.5;
                bot.vx += rx * 1; bot.vy += ry * 1; 
                if(Math.random() < 0.1) createSpark(bot.x, bot.y, -rx, -ry, '#ffffff');
            }
        }

        // --- 3. PHYSICS & BOUNDARIES ---
        bot.x += bot.vx; bot.y += bot.vy;
        bot.vx *= 0.98; bot.vy *= 0.98; // Slightly less friction for faster movement
        
        if (bot.x < 15 || bot.x > MAP_W - 15) { bot.vx *= -1.2; bot.x = Math.max(15, Math.min(MAP_W-15, bot.x)); }
        if (bot.y < 15 || bot.y > MAP_H - 15) { bot.vy *= -1.2; bot.y = Math.max(15, Math.min(MAP_H-15, bot.y)); }
        
        // Environment Interactions
        obstacles.forEach(obs => {
            const dx = obs.x - bot.x, dy = obs.y - bot.y;
            const dist = Math.hypot(dx,dy) || 1;
            
            if(obs.type === 'blackhole') {
                if (dist < obs.radius) {
                    const pull = (1 - (dist / obs.radius)) * 0.8;
                    bot.vx += (dx/dist) * pull; bot.vy += (dy/dist) * pull;
                }
                if (dist < 30) { createSpark(bot.x, bot.y, 0,0, '#8a2be2'); bot.hp = 0; }
            } else if(obs.type === 'spaceship' && obs.hp > 0) {
                if (dist < obs.radius + bot.radius) {
                    const normalX = dx/dist, normalY = dy/dist;
                    const pLen = Math.hypot(bot.vx, bot.vy);
                    bot.vx = -normalX * pLen * 1.2; bot.vy = -normalY * pLen * 1.2;
                    bot.x -= normalX * 5; bot.y -= normalY * 5;
                    createSpark(bot.x, bot.y, bot.vx, bot.vy, '#fff');
                }
            }
        });

        // Storm/Zone Damage
        if (Math.hypot(bot.x - MAP_W/2, bot.y - MAP_H/2) > voidRadius) {
            bot.hp -= 0.6;
            if(Math.random() < 0.1) createSpark(bot.x, bot.y, 0, 0, '#8a2be2');
        }

        // Handle Bot Death
        if (bot.hp <= 0) {
            bot.hp = 0;
            createSpark(bot.x, bot.y, 0, 0, '#ff0000');
            // NO RESPAWN IN BATTLE ROYALE
        }
    });

    const aliveBots = localBots.filter(b => b.hp > 0);
    let totalPlayers = aliveBots.length + (player.hp > 0 ? 1 : 0);
    
    let onlineEnemiesAlive = 0;
    if (isOnline) {
        for (const id in remotePlayers) {
            if (remotePlayers[id] && remotePlayers[id].hp > 0) onlineEnemiesAlive++;
        }
        totalPlayers = onlineEnemiesAlive + (player.hp > 0 ? 1 : 0);
    }

    playerCountDisp.innerText = `Players Remaining: ${totalPlayers}`;

    // Win Condition
    if (gameActive && player.hp > 0) {
        if (!isOnline && localBots.length > 0 && totalPlayers <= 1 && Date.now() - matchStartTime > 3000) {
            showEndScreen(true);
        } else if (isOnline && onlineEnemiesAlive === 0 && Date.now() - matchStartTime > 3000) {
            showEndScreen(true);
        }
    }
    
    if (gameActive && player.hp <= 0) {
        showEndScreen(false);
    }
    
    // Map Boundaries
    if (player.x < player.radius) { player.x = player.radius; player.vx *= -0.8; createSpark(player.x, player.y, 5, 0, '#fff'); }
    if (player.x > MAP_W - player.radius) { player.x = MAP_W - player.radius; player.vx *= -0.8; createSpark(player.x, player.y, -5, 0, '#fff'); }
    if (player.y < player.radius) { player.y = player.radius; player.vy *= -0.8; createSpark(player.x, player.y, 0, 5, '#fff'); }
    if (player.y > MAP_H - player.radius) { player.y = MAP_H - player.radius; player.vy *= -0.8; createSpark(player.x, player.y, 0, -5, '#fff'); }
    
    if (!isArenaMode) {
        voidRadius -= voidShrinkRate;
        if (Math.hypot(player.x - MAP_W/2, player.y - MAP_H/2) > voidRadius) {
            if(Math.random() < 0.2) createSpark(player.x, player.y, 0, 0, '#8a2be2');
            takeDamage(0.5, true); 
        }
    }
    
    particles.forEach((p, i) => { p.x+=p.vx; p.y+=p.vy; p.vx*=0.95; p.vy*=0.95; p.life-=p.decay; if(p.life<=0) particles.splice(i,1); });
    
    projectiles.forEach((p, i) => {
        if (p.type === 'beam') { p.life--; if(p.life<=0) projectiles.splice(i,1); return; }
        p.x+=p.vx; p.y+=p.vy; p.life--; let hit = false;
        
        // Hit Player (if projectile is from bot or remote)
        if (!player.isDead && p.owner !== 'me' && Math.hypot(p.x - player.x, p.y - player.y) < player.radius + p.size/2) {
            takeDamage(p.damage);
            createImpact(p.x, p.y, p.vx, p.vy, p.color);
            hit = true;
        }

        if (!hit) {
            for (const id in remotePlayers) {
                const ep = remotePlayers[id];
                if (Math.hypot(p.x - ep.x, p.y - ep.y) < 15 + p.size/2) {
                    if(isOnline) socket.emit('hit_enemy', { id: ep.id, damage: p.damage });
                    createImpact(p.x, p.y, p.vx, p.vy, p.color); hit = true; break;
                }
            }
        }
        
        if (!hit) {
            for (let bot of localBots) {
                if (bot.hp > 0 && p.owner !== bot.id && Math.hypot(p.x - bot.x, p.y - bot.y) < 15 + p.size/2) {
                    bot.hp -= p.damage;
                    if (bot.hp <= 0 && p.owner === 'me') kills++;
                    createImpact(p.x, p.y, p.vx, p.vy, p.color);
                    hit = true; break;
                }
            }
        }

        if(!hit) {
            for(let o of obstacles) {
                if(o.type === 'spaceship' && o.hp > 0 && Math.hypot(p.x - o.x, p.y - o.y) < o.radius + p.size/2) {
                    if(isOnline) socket.emit('hit_obstacle', { id: o.id, damage: p.damage });
                    createSpark(p.x, p.y, -p.vx*0.2, -p.vy*0.2, p.color); hit = true; break;
                }
            }
        }
        if(hit || p.x<0 || p.x>MAP_W || p.y<0 || p.y>MAP_H || p.life<=0) projectiles.splice(i,1);
    });

    if (isOnline && socket) socket.emit('player_update', { id: socket.id, x: player.x, y: player.y, hp: player.hp, shield: player.shield });
}

function drawPlayerCircle(c, x, y, r, skinImg, weaponColor) {
    // Safety check for NaN values
    if (isNaN(x) || isNaN(y) || isNaN(r)) return;

    // Outer Glow Layer (Fast Bloom)
    c.globalAlpha = 0.3;
    c.fillStyle = weaponColor;
    c.beginPath(); 
    c.arc(x, y, r + 5, 0, Math.PI * 2); 
    c.fill();
    c.globalAlpha = 1.0;

    // Strict validation for Image object to prevent InvalidStateError
    const hasValidSkin = skinImg && skinImg.complete && skinImg.naturalWidth > 0;

    if (hasValidSkin) {
        c.save(); 
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.clip();
        c.drawImage(skinImg, x - r, y - r, r * 2, r * 2); 
        c.restore();
        
        c.strokeStyle = weaponColor; 
        c.lineWidth = 2;
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.stroke();
    } else {
        c.fillStyle = '#1a1a1a'; 
        c.strokeStyle = weaponColor; 
        c.lineWidth = 3;
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.fill(); 
        c.stroke();
    }
}

function drawMinimap() {
    if (!mCtx) return;
    mCtx.clearRect(0,0, 200, 200);
    const scale = 200 / MAP_W;
    if (!isArenaMode) {
        mCtx.fillStyle = 'rgba(138, 43, 226, 0.4)'; mCtx.beginPath(); mCtx.arc(100, 100, Math.max(0, voidRadius * scale), 0, Math.PI*2); mCtx.fill();
    }
    obstacles.forEach(o => {
        if(o.type === 'blackhole') { mCtx.fillStyle = 'purple'; mCtx.beginPath(); mCtx.arc(o.x*scale, o.y*scale, 2, 0, Math.PI*2); mCtx.fill(); }
        if(o.type === 'spaceship' && o.hp > 0) { mCtx.fillStyle = 'gray'; mCtx.fillRect(o.x*scale - 3, o.y*scale - 3, 6, 6); }
    });
    mCtx.fillStyle = 'red';
    for(const id in remotePlayers) { const ep = remotePlayers[id]; mCtx.beginPath(); mCtx.arc(ep.x*scale, ep.y*scale, 3, 0, Math.PI*2); mCtx.fill(); }
    localBots.forEach(bot => { if(bot.hp > 0) { mCtx.beginPath(); mCtx.arc(bot.x*scale, bot.y*scale, 2, 0, Math.PI*2); mCtx.fill(); }});
    if(!player.isDead) { mCtx.fillStyle = '#00ff00'; mCtx.beginPath(); mCtx.arc(player.x*scale, player.y*scale, 4, 0, Math.PI*2); mCtx.fill(); }
}

function draw() {
    // Reset transform for full clear
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1.0;
    ctx.globalCompositeOperation = 'source-over';
    
    // Background clear
    ctx.fillStyle = '#0a0a10';
    ctx.fillRect(0, 0, cw, ch);
    
    if (!gameActive) return;
    
    // Camera calculations
    const cameraX = Math.floor(player.x - cw / 2); 
    const cameraY = Math.floor(player.y - ch / 2);
    
    ctx.save(); 
    ctx.translate(-cameraX, -cameraY); 
    
    // Draw Map Boundaries
    ctx.strokeStyle = '#00ffff'; 
    ctx.lineWidth = 15; 
    ctx.strokeRect(0, 0, MAP_W, MAP_H);
    
    // Draw Safe Zone (Void)
    if (!isArenaMode) {
        const validVoidRadius = Math.max(0, isNaN(voidRadius) ? 0 : voidRadius);
        ctx.beginPath(); 
        ctx.arc(MAP_W / 2, MAP_H / 2, validVoidRadius, 0, Math.PI * 2);
        ctx.strokeStyle = '#8a2be2'; 
        ctx.lineWidth = 4; 
        ctx.stroke();
    }
    
    // Render Obstacles
    obstacles.forEach(o => {
        if (!o || isNaN(o.x) || isNaN(o.y)) return;
        
        if (o.type === 'blackhole') {
            const grad = ctx.createRadialGradient(o.x, o.y, Math.max(1, o.radius * 0.1), o.x, o.y, o.radius);
            grad.addColorStop(0, '#000'); 
            grad.addColorStop(0.2, '#1a0033'); 
            grad.addColorStop(1, 'rgba(138, 43, 226, 0)');
            
            ctx.fillStyle = grad;
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, o.radius, 0, Math.PI * 2); 
            ctx.fill();
            
            ctx.fillStyle = '#000'; 
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, Math.max(1, o.radius * 0.1), 0, Math.PI * 2); 
            ctx.fill();
        } else if (o.type === 'spaceship' && o.hp > 0) {
            ctx.strokeStyle = '#00ffff'; 
            ctx.fillStyle = `rgba(0,255,255, ${Math.max(0.1, o.hp / o.maxHp)})`;
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, o.radius, 0, Math.PI * 2); 
            ctx.fill(); 
            ctx.stroke();
        }
    });
    
    // Render Remote Players
    for (const id in remotePlayers) { 
        const ep = remotePlayers[id];
        if (ep && !isNaN(ep.x) && !isNaN(ep.y)) {
            drawPlayerCircle(ctx, ep.x, ep.y, 15, ep.skin, '#ff0000'); 
        }
    }
    
    // Render Local Bots
    localBots.forEach(bot => { 
        if (bot && bot.hp > 0 && !isNaN(bot.x) && !isNaN(bot.y)) {
            const w = WEAPONS[bot.weaponIdx] || WEAPONS[0];
            drawPlayerCircle(ctx, bot.x, bot.y, 15, null, w.color); 
        }
    });
    
    // Render Particles
    particles.forEach(p => { 
        if (isNaN(p.x) || isNaN(p.y)) return;
        ctx.fillStyle = p.color; 
        ctx.globalAlpha = Math.max(0, p.life * 0.8); 
        ctx.beginPath(); 
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); 
        ctx.fill(); 
    });
    ctx.globalAlpha = 1;
    
    // Render Projectiles
    projectiles.forEach(p => { 
        if (p.type === 'beam') { 
            ctx.globalAlpha = Math.max(0, p.life / p.maxLife); 
            ctx.lineWidth = 8; 
            ctx.strokeStyle = p.color;
            ctx.beginPath(); 
            ctx.moveTo(p.x1, p.y1); 
            ctx.lineTo(p.x2, p.y2); 
            ctx.stroke();
            
            ctx.lineWidth = 2; 
            ctx.strokeStyle = '#fff'; 
            ctx.stroke();
            ctx.globalAlpha = 1;
        } else {
            if (isNaN(p.x) || isNaN(p.y)) return;
            ctx.globalAlpha = 0.4; 
            ctx.fillStyle = p.color;
            ctx.beginPath(); 
            ctx.arc(p.x, p.y, p.size + 4, 0, Math.PI * 2); 
            ctx.fill();
            
            ctx.globalAlpha = 1.0; 
            ctx.fillStyle = '#fff';
            ctx.beginPath(); 
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); 
            ctx.fill();
        }
    });
    
    // Render Local Player
    if (!player.isDead && !isNaN(player.x) && !isNaN(player.y)) {
        const w = WEAPONS[weaponsIdx] || WEAPONS[0]; 
        drawPlayerCircle(ctx, player.x, player.y, player.radius, mySkinImg, w.color);
        
        // Draw Aim Line
        ctx.beginPath(); 
        ctx.moveTo(player.x, player.y);
        const dx = (mouse.x + cameraX) - player.x;
        const dy = (mouse.y + cameraY) - player.y;
        const d = Math.hypot(dx, dy) || 1; 
        ctx.lineTo(player.x + (dx / d) * 30, player.y + (dy / d) * 30);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; 
        ctx.lineWidth = 1; 
        ctx.stroke();
    }
    
    ctx.restore();
    
    // DEBUG LAYER (Absolute Screen Coordinates)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'yellow';
    ctx.font = '24px monospace';
    ctx.fillText(`DEBUG INFO:`, 250, 50);
    ctx.fillText(`Player: ${Math.floor(player.x)}, ${Math.floor(player.y)}`, 250, 80);
    ctx.fillText(`Camera: ${cameraX}, ${cameraY}`, 250, 110);
    ctx.fillText(`Canvas: ${cw} x ${ch}`, 250, 140);
    ctx.fillText(`Active: ${gameActive} | Bots: ${localBots.length}`, 250, 170);
    
    if (Math.random() < 0.01) {
        console.log("GAME LOOP RUNNING! Player at:", player.x, player.y);
    }
}

function loop() { 
    update(); 
    draw(); 
    if (gameActive) drawMinimap(); // Fixed: actually calling drawMinimap
    requestAnimationFrame(loop); 
}
requestAnimationFrame(loop);
