/* ---------- モード合成：減衰共振器バンク（棒・板・膜・鐘・音叉） ---------- */
class ModalVoice {
  constructor(o){
    const sp = o.spec, vel = o.vel;
    this.dead = false; this.env = 1; this.relG = 1;
    this.ring = !!sp.ring;
    this.release = sp.release || 0.25;
    this.trem = sp.trem || 0; this.ph = 0;
    if (sp.bar){ this.initBar(o); return; }
    if (sp.tine){ this.initTine(o); return; }
    // 太鼓は鍵盤の半分の割合で音高が変わる（低い鍵でも可聴域の胴鳴りになる）
    const f0 = sp.drumMap ? sp.drumMap * Math.sqrt(o.freq / 261.63) : o.freq * (sp.freqScale || 1);
    this.choke = 0;
    // マレットの硬さ。強く叩くほどフェルトが潰れて硬くなり、高次モードまで励振される
    const fc = (400 + o.bright * o.bright * 10000) * (sp.velBright ? 0.35 + 0.85 * vel : 1) * Math.max(1, Math.pow(f0 / 262, 0.7));
    // 小さい（高い）音板ほど内部損失の割合が大きく、早く減衰する
    const tScale = o.decayMul * Math.pow(262 / (sp.drumMap ? 262 : o.freq), sp.decayExp || 0);
    this.modes = [];
    const add = (f, T, amp, flat) => {   // T は振幅が 1/e になる時定数（-60dB までは約 6.9 倍）
      if (f < 20 || f > SR * 0.45) return;
      const r = Math.exp(-1 / (Math.max(0.003, T) * SR)), w = TWO_PI * f / SR;
      const bw = flat ? 1 : 1 / (1 + Math.pow(f / fc, 2));
      this.modes.push({ r, w, a1: 2 * r * Math.cos(w), a2: -r * r, b: amp * bw * Math.sin(w), y1: 0, y2: 0 });
    };
    for (let i = 0; i < sp.ratios.length; i++){
      const f = f0 * sp.ratios[i], T = sp.decays[i] * tScale;
      add(f, T, sp.amps[i]);
      // 鐘は完全な回転対称ではないので、各モードがわずかに周波数の違う対に分かれ、
      // それが鐘特有のゆっくりしたうなりになる
      if (sp.doublet) add(f * (1 + sp.doublet * (0.5 + Math.random())), T * 0.9, sp.amps[i] * 0.7);
    }
    // 共鳴管：基音に同調した管が鳴りを増幅するぶん、エネルギーを早く吸い出す
    if (sp.tube) add(f0, sp.tube[0] * tScale, sp.tube[1]);
    // シンバル・ハイハット類：薄い金属板は非調和なモードが極めて密に並ぶ。
    // 楽器ごとに固定の乱数列でモードを並べ、毎回同じ楽器の音になるようにする
    if (sp.metal){
      const mt = sp.metal; let seed = mt.seed || 7;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let k = 0; k < mt.n; k++){
        const f = mt.lo * Math.pow(mt.hi / mt.lo, rnd());
        const T = mt.T * (0.6 + 0.8 * rnd()) * Math.pow(mt.lo / f, mt.tExp === undefined ? 0.3 : mt.tExp);
        add(f, T * o.decayMul, mt.amp * (0.5 + rnd()) * Math.pow(f / mt.lo, -0.35), true);
      }
    }
    // ノイズ成分：スネアの響き線、ハイハットの擦れ、シェイカーの粒、拍手など
    this.nz = null;
    if (sp.noise){
      const nzs = sp.noise;
      this.nz = { amp: nzs.amp * vel, k: Math.exp(-1 / (nzs.T * o.decayMul * SR)), e: 0,
        hp: Math.exp(-TWO_PI * nzs.hp / SR), lp: Math.exp(-TWO_PI * Math.min(SR * 0.45, nzs.lp) / SR),
        h1: 0, l1: 0, t: 0, bursts: (nzs.bursts || [0]).map(ms => Math.round(ms * SR / 1000)), bi: 0 };
    }
    // 励振パルス（接触の力積）。強打ほど接触時間が短い
    // 小さく硬い音板ほどマレットは早く跳ね返る。接触時間が音板の周期より長いと
    // その音板をほとんど励振できない（高音が鳴らなくなる）ので、音高に追従させる
    // （シンバル類のように固有の音高を持たない音は対象外）
    const ms = sp.excMs * (sp.velBright ? 1.45 - 0.8 * vel : 1) * (sp.ratios.length ? Math.min(1.6, Math.max(0.12, Math.pow(262 / f0, 0.6))) : 1);
    const L = Math.max(2, Math.round(ms * SR / 1000));
    this.exc = new Float32Array(L);
    for (let i = 0; i < L; i++){
      const win = 0.5 - 0.5 * Math.cos(TWO_PI * i / L);
      this.exc[i] = win * (2 / L) * (sp.noiseExc ? 1 + 1.5 * (Math.random() * 2 - 1) : 1);
    }
    this.i = 0;
    this.thump = makeThump((sp.knock || 0) * vel, sp.knockMs || 5, 0.8); this.ti = 0;
    // 膜の張力変調：強く叩くと膜が伸びて張力が上がり、打撃直後だけピッチが高くなる
    this.glide = sp.glide ? sp.glide[0] * vel : 0;
    this.glideK = sp.glide ? Math.exp(-16 / (sp.glide[1] * SR)) : 0;
    this.gc = 0;
    // 電磁ピックアップ（エレピ）：振動体との距離で磁束が非線形に変わる
    this.pu = sp.pickup || null;
    if (this.pu){ this.puIn = vel * this.pu.drive; this.puOff = Math.tanh(this.pu.off); this.puPrev = 0; }
    this.gain = sp.gain * (this.pu ? 0.35 + 0.65 * vel : vel);
  }
  // 鍵盤打楽器の音板（マリンバ・ビブラフォン・グロッケン）。モードごとの周波数比・初期レベル・減衰を
  // 鍵盤位置の表で与え、録音（アイオワ大学 MIS）から測った値になめらかに補間する。
  // 表は [鍵番号, モード2, モード3, …] の並び（基音は比 1・0dB）。減衰の表だけは基音の列も含む（dB/秒）
  initBar(o){
    const sp = o.spec, bar = sp.bar, vel = o.vel;
    const key = 69 + 12 * Math.log2(o.freq / 440);
    const lerp = (tab, col) => {
      if (key <= tab[0][0]) return tab[0][col];
      for (let i = 1; i < tab.length; i++){
        if (key <= tab[i][0]){ const a = tab[i - 1], b = tab[i], t = (key - a[0]) / (b[0] - a[0]); return a[col] + (b[col] - a[col]) * t; }
      }
      return tab[tab.length - 1][col];
    };
    // マレットの硬さ：強く叩くほど・明るさを上げるほど、高いモードほど強く励振される（基音から1オクターブ上がるごとの dB）
    const tilt = bar.velTilt * (vel - 0.65) + bar.brightTilt * (o.bright - bar.bright0);
    this.modes = [];
    const nm = bar.levels[0].length;   // 基音＋上のモードの数
    // mul：表の基準モードの周波数（鍵盤の音高に対する倍率）。チューブラーベルは基音の位置にモードが無く、
    // 聞こえる音高（打音）は2倍のモードの1オクターブ下に感じられる
    const fb = bar.mul ? o.freq * bar.mul : o.freq;
    for (let i = 0; i < nm; i++){
      const ratio = i ? lerp(bar.ratios, i) : 1, f = fb * ratio;
      if (f > SR * 0.45) continue;
      // 基準より低いモードは、マレットの硬さで増減させない
      const L = i ? Math.min(6, lerp(bar.levels, i) + tilt * Math.max(0, Math.log2(ratio))) : 0;
      if (L < -80) continue;
      const T = 8.686 / lerp(bar.rates, i + 1) * o.decayMul;   // dB/秒 → 振幅が 1/e になる秒数
      const r = Math.exp(-1 / (Math.max(0.002, T) * SR)), w = TWO_PI * f / SR;
      this.modes.push({ r, w, a1: 2 * r * Math.cos(w), a2: -r * r, b: Math.pow(10, L / 20) * Math.sin(w), y1: 0, y2: 0 });
      // beat：管はわずかに真円でない・肉厚が一様でないので、各モードが数分の1Hzだけ離れた対に分かれ、
      // ゆっくりした浅いうなりになる（[下限Hz, 上限Hz, 相方の振幅比]）
      if (bar.beat){
        const f2 = f + bar.beat[0] + (bar.beat[1] - bar.beat[0]) * Math.random(), w2 = TWO_PI * f2 / SR;
        this.modes.push({ r, w: w2, a1: 2 * r * Math.cos(w2), a2: -r * r, b: bar.beat[2] * Math.pow(10, L / 20) * Math.sin(w2), y1: 0, y2: 0 });
      }
    }
    // 打撃の瞬間だけの接触音（マレットの頭がつぶれる音・音板のねじれや横方向の振動）。モードの間を埋める広帯域の成分
    const nz = bar.noise, L = Math.max(2, Math.round(nz.ms * SR / 1000));
    this.thump = new Float32Array(L); this.ti = 0;
    const hp = Math.exp(-TWO_PI * nz.hp / SR), lp = Math.exp(-TWO_PI * Math.min(SR * 0.45, nz.lp) / SR);
    // 強さ・明るさで増減する（増えるのは +6dB まで）。録音では打撃の瞬間のピークがその後の鳴りのピークを大きく超えないので、
    // 1ms で立ち上がり、全長の 1/3 の時定数で消える形にして、エネルギーを保ったまま尖りを抑える
    const na = nz.amp * Math.pow(10, Math.min(6, tilt * nz.tiltOct) / 20) * Math.pow(o.freq / 262, nz.keyExp || 0);
    const A = Math.max(1, Math.round(0.001 * SR)), kd = Math.exp(-3 / L);
    let h1 = 0, l1 = 0, l2 = 0, e = 1;
    for (let i = 0; i < L; i++){
      const w = Math.random() * 2 - 1;
      h1 = hp * h1 + (1 - hp) * w; l1 = lp * l1 + (1 - lp) * (w - h1); l2 = lp * l2 + (1 - lp) * l1;   // 2段のローパス
      if (i >= A) e *= kd;
      this.thump[i] = l2 * na * (i < A ? 0.5 - 0.5 * Math.cos(Math.PI * i / A) : e) * (1 - i / L);
    }
    this.exc = new Float32Array([1]); this.i = 0;   // 各モードの強さは上で決めたので、励振は単一のインパルス
    this.glide = 0; this.glideK = 0; this.gc = 0; this.pu = null; this.nz = null; this.trem = 0;
    // ビブラフォンのモーター：共鳴管の口の羽根が回って管を開け閉めする。管が増幅するのは基音だけなので
    // 揺れるのは基音だけ。羽根は全部の管で同じ軸に付いているので、どの音も同じ位相で揺れる
    this.bt = bar.trem || null; this.btPh = -1; this.btG = 1;
    this.gain = sp.gain * 0.65 * Math.pow(vel / 0.65, bar.velExp);
  }
  // エレピ（Rhodes 型）：タイン（音叉の細い腕）の振動を電磁ピックアップで拾う。
  // タインの先端がピックアップの磁極の前を横切るとき、磁束は先端が磁極の正面に来たところで最大になる
  // 釣鐘形の変化をする（ここでは 1/(1+u²)）。コイルが拾うのはその時間変化。弱く弾くとタインの振れが小さく
  // 釣鐘の片側の坂だけを使うのでほぼ正弦波、強く弾くと山を越えて折り返すので2倍・3倍の倍音が基音を上回る
  // （低音の「バーク」）。倍音は振れが小さくなるにつれて基音より速く消える（第n倍音は基音のおよそn倍の速さ）。
  // 値はすべて jRhodes3d（1977年製 Rhodes Mark I、5段階の強さ）の録音から測った（dsp/specs.js 参照）
  initTine(o){
    const sp = o.spec, tn = sp.tine, vel = o.vel;
    const key = 69 + 12 * Math.log2(o.freq / 440);
    const lerp = (tab, col) => {
      if (key <= tab[0][0]) return tab[0][col];
      for (let i = 1; i < tab.length; i++){
        if (key <= tab[i][0]){ const a = tab[i - 1], b = tab[i], t = (key - a[0]) / (b[0] - a[0]); return a[col] + (b[col] - a[col]) * t; }
      }
      return tab[tab.length - 1][col];
    };
    this.modes = [];
    const add = (f, rate, L) => {   // rate は dB/秒、L は基音に対する振れの大きさ（dB）
      if (f > SR * 0.45) return;
      const T = 8.686 / rate * o.decayMul, r = Math.exp(-1 / (Math.max(0.002, T) * SR)), w = TWO_PI * f / SR;
      this.modes.push({ r, w, a1: 2 * r * Math.cos(w), a2: -r * r, b: Math.pow(10, L / 20) * Math.sin(w), y1: 0, y2: 0 });
    };
    add(o.freq, lerp(tn.rates, 1), 0);
    // タインの第2モード（打鍵直後だけ聞こえる金属的な「チーン」）。基音の約7.3倍（最高音域では約6.4倍）
    add(o.freq * lerp(tn.bell, 1), lerp(tn.rates, 2), lerp(tn.bell, 2) + tn.bellVel * (vel - 0.7));
    // タインの振れの大きさ（ピックアップの釣鐘の幅を1とする）。強く弾くほど大きい。明るさはピックアップを近づけるのに相当
    const A0 = Math.pow(10, lerp(tn.drive, 1)) * Math.pow(10, tn.brightK * (o.bright - tn.bright0));
    const A = A0 * Math.exp(tn.velK * (vel - 0.7));
    const c = tn.off, d = 2 * c / ((1 + c * c) * (1 + c * c));   // 静止位置での釣鐘の傾き
    // 弱く弾いたとき（線形の範囲）の基音の出力が、明るさ・音域によらずそろうように正規化する（強さには比例）
    this.tn = { A, c, prev: 1 / (1 + c * c), norm: 1 / (A0 * d * 2 * Math.sin(Math.PI * o.freq / SR)) };
    // 打鍵の機械的な響き（ハンマーがタインを打ち、鍵が底に当たる）：150〜200Hz 付近の短い成分
    const th = tn.thump, tw = TWO_PI * th[0] / SR, tr = Math.exp(-th[1] / (8.686 * SR));
    this.tnTh = { a1: 2 * tr * Math.cos(tw), a2: -tr * tr, b: Math.pow(10, th[2] / 20) * Math.exp(tn.velK * (vel - 0.7)) * Math.sin(tw), y1: 0, y2: 0 };
    this.exc = new Float32Array([1]); this.i = 0;
    this.thump = new Float32Array(0); this.ti = 0;
    this.glide = 0; this.glideK = 0; this.gc = 0; this.pu = null; this.nz = null; this.trem = 0; this.bt = null;
    this.gain = sp.gain;
  }
  noteOff(){ if (!this.ring) this.relG = decayGain(this.release); }
  tick(){
    const x = this.i < this.exc.length ? this.exc[this.i++] : 0;
    const ms = this.modes;
    if (this.bt){
      // 位相はオーディオの通し時刻から決める（ブロック先頭の時刻なので誤差は最大 128 サンプル）
      if (this.btPh < 0) this.btPh = ((typeof currentFrame === 'number' ? currentFrame : 0) * TWO_PI * this.bt[0] / SR) % TWO_PI;
      this.btPh += TWO_PI * this.bt[0] / SR;
      if (this.btPh > TWO_PI) this.btPh -= TWO_PI;
      // 開いている時間が長く、羽根が口をふさぐ短い間だけ深く落ちる形
      const c = 0.5 + 0.5 * Math.cos(this.btPh);
      this.btG = 1 - this.bt[1] * c * c;
    }
    if (this.glide > 1e-4 && (this.gc++ & 15) === 0){
      const k = 1 + this.glide;
      for (let j = 0; j < ms.length; j++) ms[j].a1 = 2 * ms[j].r * Math.cos(ms[j].w * k);
      this.glide *= this.glideK;
    }
    let s = 0;
    for (let k = 0; k < ms.length; k++){
      const m = ms[k];
      const y = m.a1 * m.y1 + m.a2 * m.y2 + m.b * x;
      m.y2 = m.y1; m.y1 = y;
      s += y;
    }
    if (this.bt) s += ms[0].y1 * (this.btG - 1);   // 揺れるのは基音（共鳴管が鳴らす分）だけ
    if (this.tn){
      // 離鍵：ダンパーがタインの振れを止める（ピックアップの手前で弱めるので、止まりぎわは倍音から消える）
      const tn = this.tn, th = this.tnTh;
      this.env *= this.relG;
      if (this.env < 1e-4) this.dead = true;
      const u = tn.A * s * this.env + tn.c, y = 1 / (1 + u * u);
      const t = th.a1 * th.y1 + th.a2 * th.y2 + th.b * x;
      th.y2 = th.y1; th.y1 = t;
      const out = (y - tn.prev) * tn.norm + t * this.env;
      tn.prev = y;
      return out * this.gain;
    }
    if (this.pu){
      const y = Math.tanh(s * this.puIn + this.pu.off) - this.puOff;
      s = y - 0.6 * this.puPrev; this.puPrev = y; // コイルは磁束の時間変化を拾う
    }
    if (this.trem){ this.ph += TWO_PI * this.trem / SR; s *= 1 + 0.3 * Math.sin(this.ph); }
    if (this.ti < this.thump.length) s += this.thump[this.ti++];
    const nz = this.nz;
    if (nz){
      if (nz.bi < nz.bursts.length && nz.t === nz.bursts[nz.bi]){ nz.e += 1; nz.bi++; }
      nz.t++;
      const w = Math.random() * 2 - 1;
      nz.h1 = nz.hp * nz.h1 + (1 - nz.hp) * w;           // 低域を除く
      nz.l1 = nz.lp * nz.l1 + (1 - nz.lp) * (w - nz.h1);  // 高域を丸める
      s += nz.l1 * nz.e * nz.amp;
      nz.e *= nz.k;
    }
    this.env *= this.relG;
    if (this.env < 1e-4) this.dead = true;
    return s * this.gain * this.env;
  }
}

