/** EAN-13 barkod (SVG). Etiket yazıcılarına doğrudan yazdırılabilir. */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function ean13Bits(code: string): string | null {
  if (!/^\d{13}$/.test(code)) return null;
  const d = code.split("").map(Number);
  const par = PARITY[d[0]];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (par[i - 1] === "L" ? L : G)[d[i]];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[d[i]];
  return bits + "101";
}

export default function Barcode({ code, height = 46 }: { code: string; height?: number }) {
  const bits = ean13Bits(code);
  if (!bits) return <div className="mono">{code}</div>;
  const w = 1.4;
  return (
    <svg width={bits.length * w + 16} height={height + 14} viewBox={`0 0 ${bits.length * w + 16} ${height + 14}`}>
      <rect width="100%" height="100%" fill="#fff" />
      {bits.split("").map((b, i) => (b === "1" ? <rect key={i} x={8 + i * w} y={2} width={w} height={height} fill="#000" /> : null))}
      <text x="50%" y={height + 12} textAnchor="middle" fontSize="10" fontFamily="monospace">{code}</text>
    </svg>
  );
}
