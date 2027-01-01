/* David Shpak mortgage site. All calculations run in the browser; rates come from data.js. */
(function(){
"use strict";
const D = window.BOI_DATA, T = window.I18N;
const $ = id => document.getElementById(id);
const WA = "972547261263";
const LANGS = ["he","ru","en"], LOC = {he:"he-IL", ru:"ru-RU", en:"en-US"};
let lang = "he";
try { const s = localStorage.getItem("lang"); if (LANGS.includes(s)) lang = s; } catch (e) {}

const t = (k, p) => {
  let s = (T[k] || [k,k,k])[LANGS.indexOf(lang)];
  if (p) for (const n in p) s = s.split("{"+n+"}").join(p[n]);
  return s;
};
const nf = v => new Intl.NumberFormat(LOC[lang], {maximumFractionDigits:0}).format(v);
const ils = v => { const r = Math.round(v) || 0; return "\u2066" + (r < 0 ? "−" : "") + "₪" + nf(Math.abs(r)) + "\u2069"; };
const pct = (v, d = 2) => "\u2066" + (+v).toFixed(d) + "%\u2069";
const date = iso => new Date(iso + (iso.length === 7 ? "-15" : "")).toLocaleDateString(LOC[lang], iso.length === 7 ? {month:"long", year:"numeric"} : {day:"numeric", month:"numeric", year:"numeric"});
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const sum = a => a.reduce((x, y) => x + y, 0);
const wa = text => `https://wa.me/${WA}?text=${encodeURIComponent(text)}`;
const waCalc = (intro, rows) => wa([t(intro), "", t("waDetails"), ...rows.map(r => "• " + r), "", t("waEnd")].join("\n"));

/* ---------- data ---------- */
const prime = D.boi.rate + 1.5;
const lastU = D.fixU[D.fixU.length-1], lastC = D.fixC[D.fixC.length-1];
/* published averages are effective annual; bank offers quote nominal annual */
const toNominal = e => 1200 * (Math.pow(1 + e/100, 1/12) - 1);
const toEffective = n => 100 * (Math.pow(1 + n/1200, 12) - 1);
const bucket = (linked, years) => {
  const edges = linked ? [5,10,15,20,25] : [1,5,10,15,20,25];
  const i = edges.findIndex(e => years <= e + 1e-9);
  return i < 0 ? edges.length : i;
};
const avgAt = (row, linked, years) => row[2 + bucket(linked, years)] || row[1];
const rowOn = (linked, iso) => {
  const list = linked ? D.fixC : D.fixU;
  let found = list[0];
  for (const r of list) { if (r[0] <= iso) found = r; else break; }
  return found;
};

const TYPES = {
  fixU:  {key:"fixU",  linked:false, variable:false, color:"#1F5FBF"},
  fixC:  {key:"fixC",  linked:true,  variable:false, color:"#0E9F7A"},
  prime: {key:"primeT",linked:false, variable:true,  color:"#C9780A"},
  varC:  {key:"varC",  linked:true,  variable:true,  color:"#8B4AA8"},
  varU:  {key:"varU",  linked:false, variable:true,  color:"#B7372F"}
};
function defaultRate(type, years){
  if (type === "prime") return +(prime - 0.5).toFixed(2);
  if (type === "varC") return +toNominal(D.varC.anchor + D.varC.margin).toFixed(2);
  if (type === "varU") return +toNominal(avgAt(lastU, false, 5)).toFixed(2);
  const linked = type === "fixC";
  return +toNominal(avgAt(linked ? lastC : lastU, linked, years)).toFixed(2);
}
const rateSource = type => type === "prime" ? t("srcPrime") : type === "varC" ? t("srcVarC", {m:date(D.varC.month)}) : type === "varU" ? t("srcVarU") : t("auto");

/* ---------- engine ---------- */
const annuity = (p, r, n) => r === 0 ? p/n : p*r/(1 - Math.pow(1+r, -n));
const loanFrom = (pay, r, n) => pay <= 0 ? 0 : pay*(1 - Math.pow(1+r, -n))/r;

function inflationFor(a, year){
  if (a.mode === "none") return 0;
  if (a.mode === "flat") return a.flat + a.bump;
  const e = D.infl;
  const v = year === 1 ? e.y1 : year === 2 ? e.f12 : year === 3 ? e.f23 : year <= 5 ? e.f35 : e.f510;
  return v.value + a.bump;
}
const baseAssume = () => ({mode:"market", flat:2, bump:0, prime:0, variable:0, method:"sp"});

function schedule(P, type, rate, months, a){
  const info = TYPES[type], pay = [], int = [], link = [], bal = [];
  let b = P;
  for (let m = 1; m <= months; m++) {
    let annual = rate;
    if (type === "prime" && m > 12) annual += a.prime;
    if ((type === "varC" || type === "varU") && m > 60) annual += a.variable;
    let l = 0;
    if (info.linked) { l = b * (Math.pow(1 + inflationFor(a, Math.ceil(m/12))/100, 1/12) - 1); b += l; }
    const r = Math.max(0, annual)/1200, left = months - m + 1, i = b*r;
    const principal = a.method === "sp" ? annuity(b, r, left) - i : b/left;
    b = Math.max(0, b - principal);
    pay.push(principal + i); int.push(i); link.push(l); bal.push(b);
  }
  return {pay, int, link, bal};
}
/* yearly effective cost of the whole cash flow, linkage included */
function effectiveCost(P, pay){
  if (!P || !pay.length) return 0;
  let lo = -0.02, hi = 0.05;
  for (let k = 0; k < 60; k++) {
    const mid = (lo+hi)/2;
    let pv = 0, d = 1;
    for (const p of pay) { d /= 1+mid; pv += p*d; }
    if (pv > P) lo = mid; else hi = mid;
  }
  return 100 * (Math.pow(1+lo, 12) - 1);
}
function build(tracks, a){
  const list = tracks.filter(x => x.amount > 0 && x.years > 0).map(x => {
    const months = Math.round(Math.min(30, Math.max(1, x.years))*12);
    return {...x, months, ...schedule(x.amount, x.type, x.rate, months, a)};
  });
  const len = Math.max(0, ...list.map(s => s.months));
  const col = k => Array.from({length:len}, (_, i) => list.reduce((v, s) => v + (s[k][i] || 0), 0));
  const month = col("pay"), int = col("int"), link = col("link");
  const bal = col("bal"), principal = sum(list.map(s => s.amount));
  const total = sum(month);
  return {list, len, month, int, link, bal, principal, total, interest:sum(int), linkage:total - principal - sum(int),
          first:month[0] || 0, max:Math.max(0, ...month), eff:effectiveCost(principal, month)};
}

/* early repayment: capitalisation fee per the 2002 order (lower of the two calculations, seniority discount) */
function breakFee(x){
  const info = TYPES[x.type];
  if (x.type === "prime") return 0;
  const n = Math.round(x.years*12), r = x.rate/1200;
  const k = info.variable ? Math.max(0, Math.min(n, Math.round(x.reset || 0))) : n;
  if (!k) return 0;
  const bucketYears = k/12;
  const now = avgAt(info.linked ? lastC : lastU, info.linked, bucketYears);
  const then = avgAt(rowOn(info.linked, x.start + "-15"), info.linked, bucketYears);
  const pay = annuity(x.amount, r, n);
  const pv = yearly => {
    const m = Math.pow(1 + yearly/100, 1/12) - 1;
    let b = x.amount, v = 0, d = 1;
    for (let i = 1; i <= k; i++) { d /= 1+m; v += pay*d; b -= pay - b*r; }
    return v + Math.max(0, b)*d;
  };
  const one = pv(now) - x.amount;
  const fee = then < toEffective(x.rate) ? Math.max(0, Math.min(one, pv(now) - pv(then))) : Math.max(0, one);
  const age = (new Date(D.fetched) - new Date(x.start + "-15")) / 31557600000;
  return fee * (age >= 5 ? 0.7 : age >= 3 ? 0.8 : 1);
}

/* ---------- state ---------- */
const state = {
  tab:"quick",
  quick:{amount:1000000, years:25, rate:null},
  tracks:[{type:"fixU", amount:400000, years:25, rate:null}, {type:"prime", amount:400000, years:20, rate:null}, {type:"varC", amount:400000, years:25, rate:null}],
  total:1200000, assume:baseAssume(), view:"pay", saved:[],
  refi:[{type:"fixU", amount:600000, years:22, rate:5.6, start:"2024-01", reset:30, offer:null},
        {type:"prime", amount:300000, years:18, rate:+(prime-0.1).toFixed(2), start:"2024-01", reset:0, offer:null}],
  withFee:true, other:0,
  budget:{type:"first", price:2000000, equity:600000, costs:50000, income:24000, debt:0, pti:0.4}
};
const rateOf = (x, years = x.years) => x.rate == null ? defaultRate(x.type, years) : x.rate;
const resolved = () => state.tracks.map(x => ({...x, rate:rateOf(x)}));

/* ---------- small html helpers ---------- */
const field = (label, attrs, note) => `<label class="f">${label}<input ${attrs}>${note ? `<small>${note}</small>` : ""}</label>`;
const typeSelect = (value, attrs) => `<label class="f wide">${t("trackType")}<select ${attrs}>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === value ? " selected" : ""}>${esc(t(v.key))}</option>`).join("")}</select></label>`;
const stat = (label, value, cls = "") => `<div class="stat ${cls}"><span>${label}</span><b>${value}</b></div>`;
const table = (head, rows) => `<div class="scroll"><table class="num"><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const dot = c => `<i class="dot" style="background:${c}"></i>`;

/* ---------- quick ---------- */
function quick(){
  const q = state.quick;
  const rate = q.rate == null ? +toNominal(lastU[1]).toFixed(2) : q.rate;
  const n = q.years*12, pay = annuity(q.amount, rate/1200, n), interest = pay*n - q.amount;
  $("q-amt").value = q.amount; $("q-years").value = q.years; $("q-rate").value = rate;
  $("q-amt-o").textContent = ils(q.amount); $("q-years-o").textContent = q.years + " " + t("yearsUnit"); $("q-rate-o").textContent = pct(rate);
  $("q-pay").textContent = ils(pay); $("q-total").textContent = ils(pay*n); $("q-int").textContent = ils(interest);
  $("q-send").href = waCalc("waCalcIntro", [`${t("amount")}: ${ils(q.amount)}`, `${t("years")}: ${q.years} ${t("yearsUnit")}`, `${t("rate")}: ${pct(rate)}`, `${t("monthly")}: ${ils(pay)}`, `${t("total")}: ${ils(pay*n)}`]);
  $("q-p").style.width = q.amount/(pay*n)*100 + "%"; $("q-i").style.width = interest/(pay*n)*100 + "%";
  const alt = q.years >= 15 ? q.years - 5 : q.years + 5;
  const p2 = annuity(q.amount, rate/1200, alt*12), s = interest - (p2*alt*12 - q.amount);
  $("q-hint").textContent = t("alt", {a:alt, y:q.years, d:ils(Math.abs(p2-pay)), s:ils(Math.abs(s)), dir:t(p2 > pay ? "up" : "down"), dir2:t(s < 0 ? "upS" : "downS")});
}

/* ---------- track builder ---------- */
function trackRows(){
  $("t-rows").innerHTML = state.tracks.map((x, i) => `
    <fieldset class="row" style="--c:${TYPES[x.type].color}">
      <div class="row-g">
        ${typeSelect(x.type, `id="t${i}-type" data-i="${i}" data-k="type"`)}
        ${field(t("sumF"), `type="number" id="t${i}-amount" data-i="${i}" data-k="amount" min="0" step="10000" value="${x.amount}"`)}
        ${field(t("yrsF"), `type="number" id="t${i}-years" data-i="${i}" data-k="years" min="1" max="30" value="${x.years}"`)}
        ${field(t("rateF"), `type="number" id="t${i}-rate" data-i="${i}" data-k="rate" min="0" max="20" step="0.05" value="${rateOf(x)}"`, `<span id="t${i}-src"></span>`)}
      </div>
      <button type="button" class="link" data-remove="${i}">${t("remove")}</button>
    </fieldset>`).join("");
}
function assumptions(){
  const a = state.assume;
  $("a-mode").value = a.mode; $("a-flat").value = a.flat; $("a-prime").value = a.prime; $("a-var").value = a.variable;
  $("a-flat").closest("label").hidden = a.mode !== "flat";
  document.querySelectorAll("[data-method]").forEach(b => b.setAttribute("aria-pressed", b.dataset.method === a.method));
}
function summaryOf(m){ return [ils(m.first), ils(m.max), ils(m.total), ils(m.interest), ils(m.linkage), pct(m.eff)]; }
const METRICS = ["sFirst","sMax","sTotal","sInterest","sLink","sEff"];

function tracks(){
  const a = state.assume, rows = resolved(), m = build(rows, a);
  state.tracks.forEach((x, i) => {
    const input = $(`t${i}-rate`); if (!input) return;
    if (x.rate == null && document.activeElement !== input) input.value = rows[i].rate;
    $(`t${i}-src`).textContent = x.rate == null ? rateSource(x.type) : t("manual");
  });
  const errs = [];
  if (!m.list.length) errs.push(t("errEmpty"));
  if (sum(m.list.filter(s => TYPES[s.type].variable).map(s => s.amount)) > m.principal*0.6667 + 1) errs.push(t("errRule"));
  if (rows.some(x => x.years > 30)) errs.push(t("errYears"));
  $("t-msg").hidden = !errs.length; $("t-msg").textContent = errs.join(" ");
  $("t-out").hidden = !m.list.length;
  if (!m.list.length) return;

  const v = summaryOf(m);
  $("t-stats").innerHTML = METRICS.map((k, i) => stat(t(k), v[i], i < 2 ? "lead" : "")).join("");
  $("t-shekel").textContent = t("perShekel", {x:(m.total/m.principal).toFixed(2)});
  $("t-today").innerHTML = stat(t("todayI"), ils(m.int[0])) + stat(t("todayL"), ils(m.link[0])) + stat(t("todayD"), ils(m.int[0]*12/365));
  $("t-by").innerHTML = table([t("trackType"), t("colPay"), t("todayI"), t("sInterest"), t("sLink"), t("colEff")],
    m.list.map(s => [dot(TYPES[s.type].color) + esc(t(TYPES[s.type].key)), ils(s.pay[0]), ils(s.int[0]), ils(sum(s.int)), ils(sum(s.pay) - s.amount - sum(s.int)), pct(effectiveCost(s.amount, s.pay))]));
  $("legend").innerHTML = m.list.map(s => `<span>${dot(TYPES[s.type].color)}${esc(t(TYPES[s.type].key))}</span>`).join("");
  stacked(m);

  const base = build(rows, {...a, prime:0});
  const stress = [["stPrime",1,{prime:1}], ["stPrime",2,{prime:2}], ["stPrime",3,{prime:3}]].map(([k, n, o]) => [t(k,{n}), build(rows, {...a, ...o}), base]);
  [1,2].forEach(n => stress.push([t("stInfl",{n}), build(rows, {...a, bump:n}), m]));
  $("t-stress").innerHTML = table([t("scenario"), t("addMonth"), t("addTotal")],
    stress.map(([label, s, ref]) => [label, ils((s.month[12]||0) - (ref.month[12]||0)), ils(s.total - ref.total)]));

  const years = [];
  for (let y = 0; y*12 < m.len; y++) {
    const cut = k => m[k].slice(y*12, y*12+12);
    years.push([y+1, ils(m.month[y*12]), ils(sum(cut("month"))), ils(sum(cut("int"))), ils(sum(cut("link"))), ils(m.bal[Math.min(y*12+11, m.len-1)])]);
  }
  $("t-yearly").innerHTML = table([t("year"), t("yPay"), t("yPaid"), t("yInt"), t("yLink"), t("yBal")], years);

  compare(m);
  const lines = rows.filter(x => x.amount > 0).map(x => `${t(TYPES[x.type].key)}: ${ils(x.amount)}, ${x.years} ${t("yearsUnit")}, ${pct(x.rate)}`);
  $("t-send").href = waCalc("waCalcIntro", [...lines, `${t("sFirst")}: ${ils(m.first)}`, `${t("sTotal")}: ${ils(m.total)}`]);
}
function compare(current){
  const box = $("t-cmp");
  if (!state.saved.length) { box.innerHTML = ""; return; }
  const cols = state.saved.map((r, i) => [t("mixN",{n:i+1}), build(r, state.assume)]).concat([[t("current"), current]]);
  const keys = ["first","max","total","interest","linkage","eff"];
  box.innerHTML = `<h4>${t("cmp")}</h4>` + table([""].concat(cols.map(c => c[0])),
    keys.map((k, i) => { const low = Math.min(...cols.map(c => c[1][k]));
      return [t(METRICS[i])].concat(cols.map(c => `<span class="${Math.abs(c[1][k]-low) < 0.005 ? "low" : ""}">${summaryOf(c[1])[i]}</span>`)); })) +
    `<button type="button" class="link" id="t-clear">${t("clear")}</button>`;
  $("t-clear").onclick = () => { state.saved = []; tracks(); };
}

/* ---------- charts ---------- */
const niceStep = v => { const p = Math.pow(10, Math.floor(Math.log10(v))), f = v/p; return (f<=1?1:f<=2?2:f<=2.5?2.5:f<=5?5:10)*p; };
const short = v => v >= 1e6 ? +(v/1e6).toFixed(1) + "M" : v >= 1000 ? +(v/1000).toFixed(1) + "K" : +v.toFixed(1);
function hover(box, W, L, R, count, xOf, content){
  const svg = box.querySelector("svg"), tip = box.querySelector(".tip"), cross = box.querySelector(".cross");
  const move = e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left)*W/r.width;
    const i = Math.max(0, Math.min(count-1, Math.round((px-L)/(W-L-R)*(count-1))));
    cross.setAttribute("x1", xOf(i)); cross.setAttribute("x2", xOf(i)); cross.setAttribute("visibility", "visible");
    tip.hidden = false; tip.dir = document.documentElement.dir; tip.innerHTML = content(i);
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, xOf(i) > W/2 ? xOf(i) - tip.offsetWidth - 10 : xOf(i) + 10)) + "px";
  };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
}
function svgFrame(W, H, B, label, body){
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" font-size="11" fill="#52657A">${body}<line class="cross" y1="10" y2="${H-B}" stroke="#0A1C31" stroke-dasharray="3 3" visibility="hidden"/></svg><div class="tip" hidden></div>`;
}
let lastMix = null;
function stacked(m){
  lastMix = m;
  const box = $("chart"); if (!box.clientWidth) return;
  const W = Math.max(280, box.clientWidth), H = 270, L = 48, R = 10, P = 10, B = 26;
  const key = state.view === "pay" ? "pay" : "bal";
  const stacks = [new Array(m.len).fill(0)];
  m.list.forEach(s => stacks.push(stacks[stacks.length-1].map((v, i) => v + (s[key][i] || 0))));
  const peak = Math.max(1, ...stacks[stacks.length-1]), step = niceStep(peak/4), top = Math.ceil(peak/step)*step;
  const x = i => L + (W-L-R)*(m.len < 2 ? 0 : i/(m.len-1)), y = v => P + (H-P-B)*(1 - v/top);
  let g = "";
  for (let v = 0; v <= top+1; v += step) g += `<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#E3E9EF"/><text x="${L-7}" y="${y(v)+4}" text-anchor="end">${short(v)}</text>`;
  const years = Math.ceil(m.len/12), every = years > 20 ? 5 : years > 8 ? 3 : 1;
  for (let yr = every; yr <= years; yr += every) g += `<text x="${x(Math.min(m.len-1, yr*12-1))}" y="${H-8}" text-anchor="middle">${yr}</text>`;
  g += m.list.map((s, k) => {
    const up = stacks[k+1].map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    const dn = stacks[k].map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).reverse();
    return `<path d="M${up.join("L")}L${dn.join("L")}Z" fill="${TYPES[s.type].color}" stroke="#fff" stroke-width="1.5"/>`;
  }).join("");
  box.innerHTML = svgFrame(W, H, B, t(state.view === "pay" ? "chartPay" : "chartBal"), g);
  /* explain the step down: a shorter track is paid off before the others */
  const ends = key === "pay" ? m.list.filter(s => s.months < m.len).sort((a, b) => a.months - b.months) : [];
  $("chart-note").hidden = !ends.length;
  $("chart-note").textContent = ends.map(s => t("chartEnd", {y:+(s.months/12).toFixed(1), t:t(TYPES[s.type].key)})).join(" ");
  hover(box, W, L, R, m.len, x, i => `<b>${t("year")} ${Math.floor(i/12)+1}, ${t("month")} ${i%12+1}</b>` +
    m.list.map(s => `<div><span>${dot(TYPES[s.type].color)}${esc(t(TYPES[s.type].key))}</span><span>${ils(s[key][i] || 0)}</span></div>`).join("") +
    `<div><b>${t("sumW")}</b><b>${ils(stacks[stacks.length-1][i])}</b></div>`);
}
function history(){
  const box = $("hist"); if (!box.clientWidth) return;
  const from = D.fixU[0][0].slice(0,7), months = [];
  for (let d = new Date(from + "-15"); d <= new Date(D.fetched.slice(0,7) + "-28"); d.setMonth(d.getMonth()+1)) months.push(d.toISOString().slice(0,7));
  const series = [["unl", false, "#1F5FBF"], ["lnk", true, "#0E9F7A"]].map(([k, linked, c]) => ({k, c, v:months.map(m => rowOn(linked, m + "-31")[1])}));
  const W = Math.max(280, box.clientWidth), H = 250, L = 36, R = 10, P = 10, B = 26;
  const top = Math.ceil(Math.max(...series.flatMap(s => s.v))), low = Math.floor(Math.min(...series.flatMap(s => s.v)));
  const x = i => L + (W-L-R)*i/(months.length-1), y = v => P + (H-P-B)*(1 - (v-low)/(top-low));
  let g = "";
  for (let v = low; v <= top; v++) g += `<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#E3E9EF"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${v}%</text>`;
  months.forEach((m, i) => { if (m.endsWith("-01") && (W > 560 || +m.slice(0,4) % 2 === 0)) g += `<text x="${x(i)}" y="${H-8}" text-anchor="middle">${m.slice(0,4)}</text>`; });
  g += series.map(s => `<polyline fill="none" stroke="${s.c}" stroke-width="2" points="${s.v.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/><circle cx="${x(months.length-1)}" cy="${y(s.v[s.v.length-1])}" r="4" fill="${s.c}" stroke="#fff" stroke-width="2"/>`).join("");
  box.innerHTML = svgFrame(W, H, B, t("histT"), g);
  hover(box, W, L, R, months.length, x, i => `<b>${date(months[i])}</b>` + series.map(s => `<div><span>${dot(s.c)}${t(s.k)}</span><span>${pct(s.v[i])}</span></div>`).join(""));
}

/* ---------- my mortgage today ---------- */
/* native month inputs follow the browser's language, so month and year are two selects */
function monthField(x, i){
  const [y, m] = x.start.split("-").map(Number), name = new Intl.DateTimeFormat(LOC[lang], {month:"long"});
  const opt = (v, label, on) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;
  const months = Array.from({length:12}, (_, k) => opt(k+1, name.format(new Date(2000, k, 1)), k+1 === m)).join("");
  const years = Array.from({length:+D.fetched.slice(0,4) - 2012}, (_, k) => opt(2013+k, 2013+k, 2013+k === y)).join("");
  return `<div class="f date">${t("startF")}<span class="ym"><select id="r${i}-sm" data-i="${i}" data-k="sm" aria-label="${t("startF")}: ${t("monthL")}">${months}</select><select id="r${i}-sy" data-k="sy" data-i="${i}" aria-label="${t("startF")}: ${t("yearL")}">${years}</select></span></div>`;
}
function refiRows(){
  $("r-rows").innerHTML = state.refi.map((x, i) => {
    const v = TYPES[x.type].variable;
    return `<fieldset class="row" style="--c:${TYPES[x.type].color}">
      <div class="row-g">
        ${typeSelect(x.type, `id="r${i}-type" data-i="${i}" data-k="type"`)}
        ${field(t("balF"), `type="number" id="r${i}-amount" data-i="${i}" data-k="amount" min="0" step="10000" value="${x.amount}"`)}
        ${field(t("leftF"), `type="number" id="r${i}-years" data-i="${i}" data-k="years" min="1" max="30" value="${x.years}"`)}
        ${field(t("curRateF"), `type="number" id="r${i}-rate" data-i="${i}" data-k="rate" min="0" max="20" step="0.05" value="${x.rate}"`)}
        ${x.type === "prime" ? "" : monthField(x, i)}
        ${v && x.type !== "prime" ? field(t("resetF"), `type="number" id="r${i}-reset" data-i="${i}" data-k="reset" min="0" max="60" value="${x.reset}"`) : ""}
        ${field(t("offerF"), `type="number" id="r${i}-offer" data-i="${i}" data-k="offer" min="0" max="20" step="0.05" value="${x.offer == null ? defaultRate(x.type, x.years) : x.offer}"`, `<span id="r${i}-src"></span>`)}
      </div>
      <button type="button" class="link" data-remove="${i}">${t("remove")}</button>
    </fieldset>`; }).join("");
}
/* shortest term (in months) whose first payment does not exceed the target */
function termFor(balance, type, rate, target, a){
  for (let n = 12; n <= 360; n++) {
    const first = schedule(balance, type, rate, n, a).pay[0];
    if (first <= target + 1) return n;
  }
  return null;
}
/* legal mixes tested next to the single fixed tracks: at least a third stays fixed */
const MIXES = [
  {key:"mixPrime", parts:[["fixU", 1/3], ["prime", 2/3]]},
  {key:"mixThree", parts:[["fixU", 1/3], ["prime", 1/3], ["varC", 1/3]]}
];
/* the whole balance in a mix, at the shortest term whose first payment does not exceed the target */
function mixFor(balance, parts, target, a){
  for (let n = 12; n <= 360; n++) {
    const tracks = parts.map(([type, share]) => ({type, amount:balance*share, years:n/12, rate:defaultRate(type, n/12)}));
    if (sum(tracks.map(x => schedule(x.amount, x.type, x.rate, n, a).pay[0])) <= target + 1)
      return {n, m:build(tracks, a), rate:sum(tracks.map(x => x.amount*x.rate))/balance};
  }
  return null;
}
function refi(){
  const a = state.assume;
  const rows = state.refi.filter(x => x.amount > 0 && x.years > 0);
  state.refi.forEach((x, i) => {
    const input = $(`r${i}-offer`); if (!input) return;
    if (x.offer == null && document.activeElement !== input) input.value = defaultRate(x.type, x.years);
    $(`r${i}-src`).textContent = x.offer == null ? rateSource(x.type) : t("manual");
  });
  $("r-out").hidden = $("r-more").hidden = !rows.length;
  if (!rows.length) return;
  const now = build(rows, a), balance = now.principal;
  const weighted = sum(rows.map(x => x.amount*x.rate))/balance;
  $("r-now").innerHTML = stat(t("nowPay"), ils(now.first), "lead") + stat(t("nowRate"), pct(weighted), "lead") +
    stat(t("nowFuture"), ils(now.total)) + stat(t("nowFutureI"), ils(now.total - balance)) +
    stat(t("todayI"), ils(now.int[0])) + stat(t("sEff"), pct(now.eff));

  const fees = rows.map(x => breakFee(x));
  const capital = sum(fees), handling = 60, service = state.withFee ? 4900 : 0;
  const exit = capital + handling + service + state.other;
  $("r-fees").textContent = t("feesLine", {f:ils(capital + handling), c:ils(capital), o:ils(handling)});
  const linked = sum(rows.filter(x => TYPES[x.type].linked).map(x => x.amount));
  $("r-idx").textContent = linked ? t("idxFee", {v:ils(linked * Math.max(0, D.cpi.yoy)/100/12/2)}) : "";

  /* whole balance in one track, payment similar to today's */
  const longest = Math.round(Math.min(30, Math.max(...rows.map(x => x.years)))*12);
  const options = Object.keys(TYPES).map(type => {
    let n = termFor(balance, type, defaultRate(type, longest/12), now.first, a);
    if (n == null) return null;
    let rate = defaultRate(type, n/12);
    n = termFor(balance, type, rate, now.first, a) || n;
    rate = defaultRate(type, n/12);
    const s = schedule(balance, type, rate, n, a);
    return {type, n, rate, pay:s.pay[0], month:s.pay, allowed:!TYPES[type].variable, types:[type], name:t(TYPES[type].key)};
  }).filter(Boolean);
  MIXES.forEach(({key, parts}) => {
    const mix = mixFor(balance, parts, now.first, a);
    if (mix) options.push({n:mix.n, rate:mix.rate, pay:mix.m.first, month:mix.m.month, allowed:true, mix:true, types:parts.map(p => p[0]), name:t(key)});
  });
  /* today's money: discounted at the current average fixed rate */
  const discount = toNominal(lastU[1]);
  const pv = pay => pay.reduce((v, p, i) => v + p/Math.pow(1 + discount/1200, i+1), 0);
  options.forEach(o => { o.save = now.total - sum(o.month) - exit; o.today = pv(now.month) - pv(o.month) - exit; });
  /* worth checking only if an option saves both in total and in today's money */
  const best = options.filter(o => o.allowed && o.save > 0 && o.today > 0).sort((p, q) => q.today - p.today)[0];
  const rec = $("r-rec");
  if (best) {
    const years = +(best.n/12).toFixed(1);
    rec.className = "verdict ok";
    rec.textContent = t("recCheck", {m:best.mix ? best.name : t("oneTrack", {t:best.name}), s:ils(best.save), p:ils(best.today)});
    $("r-rec-stats").innerHTML = stat(t("netSaveToday"), ils(best.today), "lead") + stat(t("netSave"), ils(best.save), "lead") +
      stat(t("newPay"), ils(best.pay)) + stat(t("sMax"), ils(Math.max(...best.month))) + stat(t("newYears"), years + " " + t("yearsUnit")) + stat(t("rate"), pct(best.rate));
    $("r-basis").textContent = [best.types.some(k => TYPES[k].variable) ? t("recRiskVar") : "", best.types.some(k => TYPES[k].linked) ? t("recRiskLink") : "", t("recBasis", {r:pct(discount)})].filter(Boolean).join(" ");
  } else {
    rec.className = "verdict ask"; rec.textContent = t("recNo"); $("r-rec-stats").innerHTML = ""; $("r-basis").textContent = "";
  }
  $("r-all").innerHTML = table([t("trackType"), t("colSave"), t("netSaveToday"), t("newYears"), t("rate"), t("newPay"), ""],
    options.map(o => [o.types.map(k => dot(TYPES[k].color)).join("") + esc(o.name), ils(o.save), ils(o.today), (o.n/12).toFixed(1), pct(o.rate), ils(o.pay),
      !o.allowed ? t("notAlone") : o === best ? `<b class="low">${t("best")}</b>` : ""]));

  $("r-each").innerHTML = table([t("trackType"), t("colSaveEach"), t("colVerdict"), t("colSaveM"), t("colFee")],
    state.refi.filter(x => x.amount > 0 && x.years > 0).map((x, i) => {
      const n = Math.round(Math.min(30, x.years)*12), rate = x.offer == null ? defaultRate(x.type, x.years) : x.offer;
      const old = schedule(x.amount, x.type, x.rate, n, a), neu = schedule(x.amount, x.type, rate, n, a);
      const save = sum(old.pay) - sum(neu.pay) - fees[i];
      return [dot(TYPES[x.type].color) + esc(t(TYPES[x.type].key)), ils(save), t(save > 10000 ? "vRefi" : save > 0 ? "vMaybe" : "vKeep"), ils(neu.pay[0] - old.pay[0]), ils(fees[i])];
    }));
  const lines = rows.map(x => `${t(TYPES[x.type].key)}: ${ils(x.amount)}, ${x.years} ${t("yearsUnit")}, ${pct(x.rate)}`);
  $("r-send").href = waCalc("waRefiIntro", [...lines, `${t("nowPay")}: ${ils(now.first)}`]);
}

/* ---------- budget ---------- */
const LTV = {first:.75, replace:.70, invest:.50};
function budget(){
  const b = state.budget, rate = +toNominal(lastU[1]).toFixed(2), r = rate/1200, n = 360, ltv = LTV[b.type];
  ["price","equity","costs","income","debt","pti"].forEach(k => { if (document.activeElement !== $("e-"+k)) $("e-"+k).value = b[k]; });
  document.querySelectorAll("[data-ptype]").forEach(x => x.setAttribute("aria-pressed", x.dataset.ptype === b.type));
  const byLtv = b.price*ltv, byInc = loanFrom(b.income*b.pti - b.debt, r, n), max = Math.max(0, Math.min(byLtv, byInc));
  const need = Math.max(0, b.price + b.costs - b.equity), net = b.equity - b.costs;
  $("e-max").textContent = ils(max);
  $("e-list").innerHTML = [["need", need], ["byLtv", byLtv], ["byInc", byInc], ["maxPrice", Math.max(0, Math.min(net/(1-ltv), byInc + net))]]
    .map(([k, v]) => `<li><span>${t(k)}</span><b>${ils(v)}</b></li>`).join("");
  const gap = need - max, v = $("e-verdict");
  v.className = "verdict " + (gap <= 1 ? "ok" : "no");
  v.textContent = gap <= 1 ? t("fits", {p:ils(annuity(need, r, n))}) : t("short", {g:ils(gap), w:t(byInc < byLtv ? "wInc" : "wLtv")});
  $("e-fine").textContent = t("budgetFine", {r:pct(rate)});
  const plain = k => t(k).replace(" (₪)", "");
  $("e-send").href = waCalc("waCalcIntro", [`${t("ptype")}: ${t(b.type)}`, ...["price","equity","costs","income","debt"].map(k => `${plain(k)}: ${ils(b[k])}`), `${t("pti")}: ${pct(b.pti*100, 0)}`, `${t("maxLoan")}: ${ils(max)}`, v.textContent]);
}

/* ---------- Bank of Israel data ---------- */
function dataSection(){
  const eff = lastU[0] > lastC[0] ? lastU[0] : lastC[0];
  const tick = [["boiRate", pct(D.boi.rate)], ["prime", pct(prime)], ["avgFixU", pct(lastU[1])], ["avgFixC", pct(lastC[1])], ["infl1y", pct(D.infl.y1.value)]];
  $("tick").innerHTML = tick.map(([k, v]) => `<li><span>${t(k)}</span><b>${v}</b></li>`).join("");
  $("tick-src").textContent = t("tickSrc", {d:date(eff)});
  const age = (Date.now() - new Date(D.fetched))/864e5;
  $("stale").hidden = age < 45; $("stale").textContent = t("stale", {d:date(D.fetched)});
  $("d-sub").textContent = t("dataSub", {d:date(D.fetched)});
  $("d-stats").innerHTML = stat(t("boiRate"), pct(D.boi.rate)) + stat(t("prime"), pct(prime)) + stat(t("avgFixU"), pct(lastU[1])) + stat(t("avgFixC"), pct(lastC[1])) +
    stat(`${t("varAvg")} · ${date(D.varC.month)}`, pct(D.varC.anchor + D.varC.margin)) + stat(`${t("cpiNow")} · ${date(D.cpi.month)}`, pct(D.cpi.yoy)) +
    stat(t("fc1y"), pct(D.infl.forecasters.value)) + stat(t("infl1y"), pct(D.infl.y1.value));
  const terms = [[t("upTo",{a:1}), 1, 5], [t("between",{a:1,b:5}), 5, 5], [t("between",{a:5,b:10}), 10, 10], [t("between",{a:10,b:15}), 15, 15], [t("between",{a:15,b:20}), 20, 20], [t("between",{a:20,b:25}), 25, 25], [t("over",{a:25}), 30, 30]];
  $("d-terms").innerHTML = table([t("term"), t("unl"), t("lnk")], terms.map(([label, u, c]) => [label, pct(avgAt(lastU, false, u)), pct(avgAt(lastC, true, c))]));
  $("d-exp").innerHTML = table([t("year"), t("expT")], [["ex1","y1"],["ex2","f12"],["ex3","f23"],["ex4","f35"],["ex6","f510"]].map(([k, v]) => [t(k), pct(D.infl[v].value)]));
}

/* ---------- language, tabs, events ---------- */
function setLang(next){
  lang = next;
  try { localStorage.setItem("lang", next); } catch (e) {}
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
  document.title = t("title");
  document.querySelectorAll("[data-t]").forEach(e => e.textContent = t(e.dataset.t));
  document.querySelectorAll("[data-al]").forEach(e => e.setAttribute("aria-label", t(e.dataset.al)));
  document.querySelectorAll("[data-wa]").forEach(e => e.href = wa(t(e.dataset.wa)));
  document.querySelectorAll("[data-basket]").forEach(b => b.textContent = t("basket", {n:b.dataset.basket}));
  document.querySelectorAll("[data-lang]").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === lang));
  trackRows(); refiRows(); renderAll();
}
function renderAll(){ assumptions(); quick(); tracks(); refi(); budget(); dataSection(); history(); }
function showTab(name){
  state.tab = name;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === name));
  document.querySelectorAll("[data-panel]").forEach(p => p.hidden = p.dataset.panel !== name);
  $("assume-box").hidden = !(name === "tracks" || name === "refi");
  if (name === "tracks" && lastMix) stacked(lastMix);
}

function bindRows(boxId, list, redraw, calc, make){
  const box = $(boxId);
  box.addEventListener("input", e => {
    const {i, k} = e.target.dataset; if (i === undefined) return;
    const x = list()[i];
    if (k === "type") { x.type = e.target.value; if ("offer" in x) x.offer = null; else x.rate = null; redraw(); }
    else if (k === "sm" || k === "sy") {
      const iso = $(`r${i}-sy`).value + "-" + String($(`r${i}-sm`).value).padStart(2, "0"), max = D.fetched.slice(0,7);
      x.start = iso < "2013-05" ? "2013-05" : iso > max ? max : iso;
      [$(`r${i}-sy`).value, $(`r${i}-sm`).value] = x.start.split("-").map(Number);
    }
    else if (k === "offer" || (k === "rate" && !("offer" in x))) x[k] = e.target.value === "" ? null : +e.target.value;
    else x[k] = +e.target.value || 0;
    calc();
  });
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-remove]"); if (!b) return;
    list().splice(+b.dataset.remove, 1); redraw(); calc();
  });
  make.addEventListener("click", () => { if (list().length < 8) { list().push(boxId === "t-rows" ? {type:"fixC", amount:100000, years:20, rate:null} : {type:"fixC", amount:100000, years:15, rate:3.9, start:"2023-01", reset:24, offer:null}); redraw(); calc(); } });
}
bindRows("t-rows", () => state.tracks, trackRows, tracks, $("t-add"));
bindRows("r-rows", () => state.refi, refiRows, refi, $("r-add"));

[["q-amt","amount"],["q-years","years"],["q-rate","rate"]].forEach(([id, k]) => $(id).addEventListener("input", e => { state.quick[k] = +e.target.value; quick(); }));
$("t-total").addEventListener("input", e => state.total = +e.target.value || 0);
document.querySelectorAll("[data-basket]").forEach(b => b.addEventListener("click", () => {
  const parts = {1:[["fixU",1,25]], 2:[["fixU",1/3,25],["varC",1/3,25],["prime",1/3,25]], 3:[["fixU",.5,25],["prime",.5,25]]}[b.dataset.basket];
  state.tracks = parts.map(([type, share, years]) => ({type, amount:Math.round(state.total*share), years, rate:null}));
  trackRows(); tracks();
}));
const assumeChanged = () => { assumptions(); tracks(); refi(); };
$("a-mode").addEventListener("change", e => { state.assume.mode = e.target.value; assumeChanged(); });
[["a-flat","flat"],["a-prime","prime"],["a-var","variable"]].forEach(([id, k]) => $(id).addEventListener("input", e => { state.assume[k] = +e.target.value || 0; tracks(); refi(); }));
document.querySelectorAll("[data-method]").forEach(b => b.addEventListener("click", () => { state.assume.method = b.dataset.method; assumeChanged(); }));
document.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => {
  state.view = b.dataset.view; document.querySelectorAll("[data-view]").forEach(x => x.setAttribute("aria-pressed", x === b)); if (lastMix) stacked(lastMix);
}));
$("t-save").addEventListener("click", () => { if (state.saved.length >= 3) state.saved.shift(); state.saved.push(resolved()); tracks(); });
$("r-fee").addEventListener("change", e => { state.withFee = e.target.checked; refi(); });
$("r-other").addEventListener("input", e => { state.other = Math.max(0, +e.target.value || 0); refi(); });
["price","equity","costs","income","debt","pti"].forEach(k => $("e-"+k).addEventListener("input", e => { state.budget[k] = +e.target.value || 0; budget(); }));
document.querySelectorAll("[data-ptype]").forEach(b => b.addEventListener("click", () => { state.budget.type = b.dataset.ptype; budget(); }));
document.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach(a => a.addEventListener("click", () => showTab(a.dataset.goto)));
document.querySelectorAll("[data-lang]").forEach(b => b.addEventListener("click", () => setLang(b.dataset.lang)));
$("copy").addEventListener("click", () => {
  const text = t("priceText"), area = $("copy-area");
  const manual = () => { area.hidden = false; area.value = text; area.select(); };
  if (!navigator.clipboard) return manual();
  navigator.clipboard.writeText(text).then(() => { $("copy").textContent = t("copied"); setTimeout(() => $("copy").textContent = t("copyBtn"), 2000); }, manual);
});
document.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => $(b.dataset.open).showModal()));
document.addEventListener("touchstart", () => {}, {passive:true});
const menu = $("menu");
function goTo(b){
  if (b.dataset.go) showTab(b.dataset.go);
  requestAnimationFrame(() => $(b.dataset.target).scrollIntoView());
}
document.querySelectorAll(".dock button").forEach(b => b.addEventListener("click", () => goTo(b)));
menu.addEventListener("click", e => {
  if (e.target === menu) return menu.close();
  const b = e.target.closest("button[data-target]"); if (!b) return;
  menu.close(); goTo(b);
});
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
const panel = $("a11y-panel"), opener = $("a11y-btn");
const togglePanel = open => { panel.hidden = !open; opener.setAttribute("aria-expanded", open); };
opener.addEventListener("click", () => togglePanel(panel.hidden));
addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) { togglePanel(false); opener.focus(); } });
panel.addEventListener("click", e => { const b = e.target.closest("button"); if (b) b.setAttribute("aria-pressed", document.documentElement.classList.toggle(b.dataset.a)); });
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (lastMix) stacked(lastMix); history(); }, 150); });

/* keep what the visitor typed when the page is updated while open */
const hot = window.claude && window.claude.hot;
function start(saved){ if (saved && saved.tracks) Object.assign(state, saved); setLang(lang); showTab(state.tab); }
if (hot && hot.snapshot) hot.snapshot(() => state);
if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
})();
