const SPHERO_UUID_BASE = "-574f-4f20-5370-6865726f2121";
const API_V2_SERVICE = "00010001" + SPHERO_UUID_BASE;
const API_V2_CHARACTERISTIC = "00010002" + SPHERO_UUID_BASE;
const ANTI_DOS_SERVICE = "00020001" + SPHERO_UUID_BASE;
const ANTI_DOS_CHARACTERISTIC = "00020005" + SPHERO_UUID_BASE;

// --- Droid Asset Libraries ---
const SOUND_BANKS = {
  agree: [1077, 1118, 3302, 3394, 3439, 3446, 1123, 1130],
  disagree: [787, 896, 998, 3101, 3172, 3251, 3258],
  happy: [612, 622, 630, 2600, 2708, 2726, 2919, 2935],
  sad: [1163, 1236, 1240, 3484, 3608, 3686, 3693],
  angry: [1910, 3797, 3810, 2797],
  scared: [218, 264, 268, 1737, 1809, 1821, 3797],
  chatty: [352, 430, 544, 1950, 2061, 2174, 2276, 2399, 2524],
  repair: [2970, 3825, 1915],
  hack: [1704, 2586, 1308],
  investigate: [352, 1950, 2813, 2841, 2856],
  celebrate: [2600, 2919, 3302, 3439]
};

const ANIM_BANKS = {
  agree: [21], // EMOTE_YES
  disagree: [16, 44], // EMOTE_NO, WWM_NO
  happy: [13, 40], // EMOTE_HAPPY, WWM_HAPPY
  sad: [17, 47], // EMOTE_SAD, WWM_SAD
  angry: [8, 31, 39], // EMOTE_ANGRY, WWM_ANGRY, WWM_FRUSTRATED
  scared: [19, 48], // EMOTE_SCARED, WWM_SCARED
  chatty: [10], // EMOTE_CHATTY
  repair: [41, 38, 43], // WWM_JITTERY, WWM_FIERY, WWM_LONG_SHAKE
  hack: [22, 35, 36], // EMOTE_SCAN, WWM_CURIOUS, WWM_DOUBLE_TAKE
  patrol: [30], // PATROL_PATROLLING
  spin: [20], // EMOTE_SPIN
  investigate: [22, 35], // EMOTE_SCAN, WWM_CURIOUS
  celebrate: [12, 37, 20] // EMOTE_EXCITED, WWM_EXCITED, EMOTE_SPIN
};

export class SpheroR2D2 {
  device: BluetoothDevice | null = null;
  controlChar: BluetoothRemoteGATTCharacteristic | null = null;
  isConnected = false;
  seqNum = 0;
  packetQueue: Uint8Array[] = [];
  isWriting = false;
  onDisconnectCallback: (() => void) | null = null;

  async connect(onDisconnect: () => void) {
    this.onDisconnectCallback = onDisconnect;
    try {
      this.device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [API_V2_SERVICE, ANTI_DOS_SERVICE]
      });

      this.device.addEventListener('gattserverdisconnected', () => this.handleDisconnect());

      const server = await this.device.gatt?.connect();
      if (!server) throw new Error("Could not connect to GATT server");

      // 1. Anti-DOS Handshake
      const antiDosService = await server.getPrimaryService(ANTI_DOS_SERVICE);
      const antiDosChar = await antiDosService.getCharacteristic(ANTI_DOS_CHARACTERISTIC);
      await antiDosChar.writeValueWithResponse(new TextEncoder().encode("usetheforce...band"));

      // 2. Initialize Control Characteristic
      const controlService = await server.getPrimaryService(API_V2_SERVICE);
      this.controlChar = await controlService.getCharacteristic(API_V2_CHARACTERISTIC);

      this.isConnected = true;

      // 3. Send Wake Command
      this.sendCmd(0x13, 0x0D, []);

      // 4. Set initial volume and LEDs
      setTimeout(() => {
        this.updateVolume(200);
        this.updateLED('frontLogic', 0, 170, 255);
        this.updateLED('rearLogic', 255, 0, 0);
        this.updateLED('logicInt', 255);
      }, 800);

      return true;
    } catch (error) {
      console.error("Connection failed:", error);
      throw error;
    }
  }

  async disconnect() {
    if (this.device && this.device.gatt?.connected) {
      // Turn off LEDs
      this.sendCmd(0x1A, 0x0E, [0x00, 0x07, 0, 0, 0]);
      this.sendCmd(0x1A, 0x0E, [0x00, 0x70, 0, 0, 0]);
      // Sleep
      this.sendCmd(0x13, 0x01, [0x00, 0x00, 0x00, 0x00, 0x00]);
      
      await new Promise(resolve => setTimeout(resolve, 800));
      this.device.gatt.disconnect();
    }
  }

  private handleDisconnect() {
    this.isConnected = false;
    this.isWriting = false;
    this.packetQueue = [];
    if (this.onDisconnectCallback) this.onDisconnectCallback();
  }

  private escapeBytes(payload: number[]) {
    const escaped: number[] = [];
    for (let b of payload) {
      if (b === 0x8D) escaped.push(0xAB, 0x05);
      else if (b === 0xD8) escaped.push(0xAB, 0x50);
      else if (b === 0xAB) escaped.push(0xAB, 0x23);
      else escaped.push(b);
    }
    return escaped;
  }

  private async processQueue() {
    if (this.isWriting || this.packetQueue.length === 0 || !this.controlChar || !this.isConnected) return;
    this.isWriting = true;
    const packet = this.packetQueue.shift();
    if (packet) {
      try {
        await this.controlChar.writeValueWithoutResponse(packet);
      } catch (e) {
        console.warn("Write Error:", e);
      }
    }
    this.isWriting = false;
    if (this.packetQueue.length > 0) setTimeout(() => this.processQueue(), 15);
  }

  sendCmd(did: number, cid: number, data: number[] = []) {
    if (!this.controlChar || !this.isConnected) return;
    const flags = 0x0A;
    const seq = this.seqNum;
    this.seqNum = (this.seqNum + 1) & 0xFF;
    
    let sum = flags + did + cid + seq;
    for (let b of data) sum += b;
    
    const packet = [flags, did, cid, seq, ...data, (~sum) & 0xFF];
    const escaped = this.escapeBytes(packet);
    this.packetQueue.push(new Uint8Array([0x8D, ...escaped, 0xD8]));
    this.processQueue();
  }

  updateLED(type: 'frontLogic' | 'rearLogic' | 'logicInt' | 'holoInt', r = 0, g = 0, b = 0) {
    if (!this.isConnected) return;
    switch(type) {
      case 'frontLogic': this.sendCmd(0x1A, 0x0E, [0x00, 0x07, r, g, b]); break;
      case 'rearLogic': this.sendCmd(0x1A, 0x0E, [0x00, 0x70, r, g, b]); break;
      case 'logicInt': this.sendCmd(0x1A, 0x0E, [0x00, 0x08, r]); break;
      case 'holoInt': this.sendCmd(0x1A, 0x0E, [0x00, 0x80, r]); break;
    }
  }

  updateVolume(vol: number) {
    this.sendCmd(0x1A, 0x08, [vol]);
  }

  playSound(id: number) {
    const msb = (id >> 8) & 0xFF;
    const lsb = id & 0xFF;
    this.sendCmd(0x1A, 0x07, [msb, lsb, 0x00]);
  }

  playAnim(id: number) {
    this.sendCmd(0x17, 0x05, [0x00, id]);
  }

  updateDome(angle: number) {
    if (!this.isConnected) return;
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, parseFloat(angle.toString()), false);
    this.sendCmd(0x17, 0x0F, Array.from(new Uint8Array(buffer)));
  }

  setStance(mode: 1 | 2 | 3) { // 1: Tripod, 2: Bipod, 3: Waddle
    this.sendCmd(0x17, 0x0D, [mode]);
  }

  // --- High Level Roleplay & Emotion Engine ---
  
  async performRoleplayAction(emotion: string, action: string, specificDomeAngle?: number) {
    if (!this.isConnected) return;

    // 1. Handle Dome Movement
    if (specificDomeAngle !== undefined) {
      this.updateDome(specificDomeAngle);
    } else if (emotion === 'disagree') {
      // Shake head left and right
      this.updateDome(-45);
      setTimeout(() => this.updateDome(45), 300);
      setTimeout(() => this.updateDome(0), 600);
    } else if (emotion === 'agree') {
      // Quick nod (simulated by a slight wiggle)
      this.updateDome(15);
      setTimeout(() => this.updateDome(-15), 200);
      setTimeout(() => this.updateDome(0), 400);
    } else if (action === 'scan' || action === 'investigate') {
      // Sweeping scan
      this.updateDome(-90);
      setTimeout(() => this.updateDome(90), 800);
      setTimeout(() => this.updateDome(0), 1600);
    }

    // 2. Handle LEDs based on action/emotion
    if (action === 'hack' || emotion === 'angry') {
      this.updateLED('frontLogic', 255, 0, 0); // Red
      setTimeout(() => this.updateLED('frontLogic', 0, 170, 255), 2000); // Back to blue
    } else if (action === 'repair' || emotion === 'scared') {
      this.updateLED('frontLogic', 255, 255, 0); // Yellow
      setTimeout(() => this.updateLED('frontLogic', 0, 170, 255), 2000);
    }

    // 3. Play Sound
    const soundCategory = SOUND_BANKS[emotion as keyof typeof SOUND_BANKS] || SOUND_BANKS[action as keyof typeof SOUND_BANKS] || SOUND_BANKS.chatty;
    if (soundCategory) {
      const randomSound = soundCategory[Math.floor(Math.random() * soundCategory.length)];
      this.playSound(randomSound);
    }

    // 4. Play Animation
    const animCategory = ANIM_BANKS[action as keyof typeof ANIM_BANKS] || ANIM_BANKS[emotion as keyof typeof ANIM_BANKS];
    if (animCategory) {
      const randomAnim = animCategory[Math.floor(Math.random() * animCategory.length)];
      this.playAnim(randomAnim);
    }

    // 5. Special Stance Overrides
    if (action === 'patrol' || action === 'secure') {
      this.setStance(1); // Tripod for moving
    } else if (action === 'celebrate') {
      this.setStance(3); // Waddle
      setTimeout(() => this.setStance(2), 3000); // Back to bipod
    }
  }
}

export const sphero = new SpheroR2D2();
