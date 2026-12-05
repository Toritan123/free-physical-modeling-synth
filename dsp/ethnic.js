/* ---------- スチールパン：音域ごとの部分音＋ドーム形の音面の2次の非線形結合 ----------
 * スチールパンの1つの音は、ドラム缶の底を叩き出して作った楕円形の浅いドーム（音面）。
 * 職人が音面の形を整えて、モードを基音・1オクターブ上・1オクターブと5度上（1 : 2 : 3）にそろえている。
 * 音面は平らでなく反っているので、振れが大きいと復元力が振れの2乗に比例する成分を持つ（2次の非線形性）。
 * このため基音の振動が2倍の周波数で1オクターブ上のモードを揺すり、基音と2倍のモードが3倍のモードを揺する。
 * 叩いた瞬間より少し遅れて倍音が膨らむこと、強く叩くほど倍音の割合が増えて金属的になることは、これで説明できる。
 * 部分音ごとの比・レベル・減衰と結合の強さは、テナーパンの録音（SASS-E、ビクトリア大学）から測った（dsp/specs.js 参照）。
 * 表は [鍵番号, 値…] の並びで、鍵盤位置で直線補間する */
// 鍵番号 key での表 tab の col 列の値（鍵盤位置で直線補間、両端は端の値）
function lerpAt(tab, key, col){
  if (key <= tab[0][0]) return tab[0][col];
  for (let i = 1; i < tab.length; i++){
    if (key <= tab[i][0]){ const a = tab[i - 1], b = tab[i], t = (key - a[0]) / (b[0] - a[0]); return a[col] + (b[col] - a[col]) * t; }
  }
  return tab[tab.length - 1][col];
}
class PanVoice {
  constructor(o){
    const sp = o.spec, pn = sp.pan, vel = o.vel;
    this.dead = false; this.env = 1; this.relG = 1;
    this.ring = !!sp.ring;
    this.release = sp.release || 0.3;
    const key = 69 + 12 * Math.log2(o.freq / 440);
    const lerp = (tab, col) => lerpAt(tab, key, col);
    // スティック（ゴム巻き）の硬さ：強く叩くほど（ゴムが潰れて接触が短くなる）・明るさを上げるほど、
    // 高い部分音ほど強く直接励振される（1オクターブあたり dB）。これとは別に、非線形結合による倍音が強さとともに増える
    const tilt = lerp(pn.velTilt, 1) * (vel - 0.65) + pn.brightTilt * (o.bright - 0.5);
    // 基音＋上の部分音の数（録音では部分音がほぼ正確に整数倍にそろっている）。表は5倍までで、
    // 6倍より上（upper）は5倍の値から延ばす：直接の励振は1つ上がるごとに slope dB、減衰は (k/5)^rateExp 倍に速く、結合は5倍の kap 倍（鍵盤位置で補間）
    const up = pn.upper, nm = pn.levels[0].length + (up ? up.n : 0);
    // 音面のうなり：音面は完全に対称ではなく、隣の音面や胴とも結合しているので、各部分音のモードが
    // 数 Hz だけ周波数の違う2つに分かれていて、音量が揺れながら減衰する（録音では毎秒 2〜10 回、1〜4 dB）。
    // 分かれ方は音面ごとに決まっているので、鍵番号と部分音の番号から決まる擬似乱数で選ぶ（毎回同じ音になる）
    const bt = pn.beat;
    const hash = n => { let h = (n * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h = (h ^ (h >>> 13)) >>> 0; return h / 4294967296; };
    const kn = Math.round(key);
    this.m = [];
    for (let k = 0; k < nm; k++){
      const f = o.freq * (k + 1), on = f < SR * 0.45, w = TWO_PI * Math.min(f, SR * 0.45) / SR;
      const k5 = Math.min(k, 4), ex = k - k5;   // 表の列と、5倍より上の何番目か
      const L = k ? lerp(pn.levels, k5) + (ex ? up.slope * ex : 0) + tilt * Math.log2(k + 1) : 0;
      const rate = lerp(pn.rates, k5 + 1) * (ex ? Math.pow((k + 1) / 5, up.rateExp) : 1);
      const T = 8.686 / rate * o.decayMul;   // dB/秒 → 振幅が 1/e になる秒数
      const r = on ? Math.exp(-1 / (Math.max(0.002, T) * SR)) : 0;
      // 2次の結合の強さ。kap は「振れ 1 どうしの積が、結合で1秒あたりに増やす振れ」（鍵盤位置で補間）。
      // 共振器を共振周波数で揺すると1サンプルあたり 入力/(2·sin w) ずつ振れが増え、
      // 振れ 1 の2つの部分音の積に含まれる和の周波数の成分は 1/2 なので、係数は kap·4·sin w / SR。
      // 強く叩くほど振れが大きく、結合が効く（2倍は強さに比例、3倍・4倍は強さの2乗・3乗に比例して増える）
      // 「減衰・余韻」で減衰を遅くすると結合で溜まる振れがそのぶん大きくなるので、結合をその分だけ弱めて倍音の割合を保つ（速くするときはそのまま）
      const q = k && on ? lerp(pn.kap, k5) * (ex ? lerp(up.kap, 1) : 1) * vel * 4 * Math.sin(w) / SR / Math.max(1, o.decayMul) : 0;
      const b = on ? Math.pow(10, L / 20) * Math.sin(w) : 0;
      const md = { a1: 2 * r * Math.cos(w), a2: -r * r, b, q, y1: 0, y2: 0, pa1: 0, pa2: 0, pg: 0, p1: 0, p2: 0 };
      if (bt && on){
        // 相方のモード：[下限 Hz, 上限 Hz] の間の差、[下限, 上限] の振幅比。上下どちらにずれるかも擬似乱数
        const u = hash(kn * 16 + k), v = hash(kn * 16 + k + 7), sg = hash(kn * 16 + k + 13) < 0.5 ? -1 : 1;
        const f2 = f + sg * (bt.hz[0] + (bt.hz[1] - bt.hz[0]) * u), w2 = TWO_PI * Math.min(f2, SR * 0.45) / SR;
        md.pa1 = 2 * r * Math.cos(w2); md.pa2 = -r * r;
        // 2つのモードの振れの和が、打った瞬間には1つのモードのときと同じになるように分ける（あとはうなりで揺れる）
        const g = bt.amp[0] + (bt.amp[1] - bt.amp[0]) * v;
        md.b /= 1 + g; md.q /= 1 + g;
        md.pg = g * Math.sin(w2) / Math.sin(w);   // 入力に掛ける比（周波数の違いによる利得の差を補正）
      }
      this.m.push(md);
    }
    // 隣の音面の共鳴：1枚の鋼板に全部の音が並んでいるので、1つの音を叩くと他の音面も弱く鳴る。
    // テナーパンは外周の隣どうしが4度・5度、内周がその1オクターブ上に並ぶので、4度・5度・オクターブ離れた音ほど強く鳴る。
    // [半音の差, 強さ dB] の各音面に、基音・1オクターブ上・3倍（パンの音面はどれも 1 : 2 : 3 に調律されている）のモードを置く
    this.hm = [];
    if (pn.halo){
      const hl = pn.halo, ha = Math.pow(10, hl.level / 20);
      for (const [d, db0] of hl.notes){
        // どの隣の音面がよく鳴るかは、楽器の作りと音面の位置で音ごとにまちまち（録音では一度に目立つのは1〜3個で、ほかはずっと弱い）。
        // 全部が同じ強さで鳴ると和音に聞こえるので、音面ごとに 0〜rand dB 弱める量を擬似乱数で決める（毎回同じ）
        const db = db0 - (hl.rand || 0) * hash(kn * 64 + d + 32);
        const kk = key + d, fh = o.freq * Math.pow(2, d / 12);
        for (let h = 1; h <= 3; h++){
          const f = fh * h; if (f > SR * 0.45 || f < 40) continue;
          const w = TWO_PI * f / SR;
          // 減衰はその音の高さの音面と同じ（表を半音ずらして読む）
          const rate = lerpAt(pn.rates, kk, h);
          const r = Math.exp(-rate / (8.686 * SR) * (1 / o.decayMul));
          this.hm.push({ a1: 2 * r * Math.cos(w), a2: -r * r, b: ha * Math.pow(10, (db + (h === 1 ? 0 : h === 2 ? hl.oct : hl.third)) / 20) * Math.sin(w), y1: 0, y2: 0 });
        }
      }
    }
    // 打撃の瞬間の接触音（ゴムの先端が鋼板に当たる音）：短い帯域ノイズ
    const nz = pn.noise, NL = Math.max(2, Math.round(nz.ms * SR / 1000));
    this.thump = new Float32Array(NL); this.ti = 0;
    const hp = Math.exp(-TWO_PI * nz.hp / SR), lp = Math.exp(-TWO_PI * Math.min(SR * 0.45, nz.lp) / SR);
    const na = nz.amp * Math.pow(vel, nz.velExp) * Math.pow(10, Math.min(6, tilt * nz.tiltOct) / 20);
    let h1 = 0, l1 = 0, l2 = 0;
    for (let i = 0; i < NL; i++){
      const wn = Math.random() * 2 - 1;
      h1 = hp * h1 + (1 - hp) * wn; l1 = lp * l1 + (1 - lp) * (wn - h1); l2 = lp * l2 + (1 - lp) * l1;
      this.thump[i] = l2 * na * Math.exp(-3 * i / NL) * Math.min(1, i / 24);
    }
    this.x = 1;   // 励振は単一のインパルス（各部分音の強さは上で決めた）
    this.prev = new Float64Array(nm);
    // 音域ごとの音量（録音の同じ強さの打撃のピークにそろえる、dB）
    this.gain = sp.gain * Math.pow(10, lerp(pn.level, 1) / 20) * 0.65 * Math.pow(vel / 0.65, pn.velExp);
  }
  noteOff(){ if (!this.ring) this.relG = decayGain(this.release); }
  tick(){
    const x = this.x; this.x = 0;
    const m = this.m, n = m.length, p = this.prev;
    for (let k = 0; k < n; k++) p[k] = m[k].y1 + m[k].p1;   // 部分音ごとの音面の振れ（対の2つのモードの和）
    let s = 0;
    for (let k = 0; k < n; k++){
      const md = m[k];
      let inp = md.b * x;
      // k+1 倍の部分音は、周波数の和が k+1 倍になる2つの部分音の積で揺すられる（i+j = k+1）
      if (md.q){
        let c = 0;
        for (let i = 0, j = k - 1; i <= j; i++, j--) c += p[i] * p[j];
        inp += md.q * c;
      }
      const y = md.a1 * md.y1 + md.a2 * md.y2 + inp;
      md.y2 = md.y1; md.y1 = y; s += y;
      if (md.pg){
        const z = md.pa1 * md.p1 + md.pa2 * md.p2 + md.pg * inp;
        md.p2 = md.p1; md.p1 = z; s += z;
      }
    }
    const hm = this.hm;
    for (let k = 0; k < hm.length; k++){
      const md = hm[k], y = md.a1 * md.y1 + md.a2 * md.y2 + md.b * x;
      md.y2 = md.y1; md.y1 = y; s += y;
    }
    if (this.ti < this.thump.length) s += this.thump[this.ti++];
    this.env *= this.relG;
    if (this.env < 1e-4) this.dead = true;
    return s * this.gain * this.env;
  }
}
