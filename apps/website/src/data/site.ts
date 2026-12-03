import {
  ChartColumn,
  CalendarDays,
  Layers,
  LinkHorizontal,
  Sparkles,
  Users,
} from "@lucide/astro";

export type Plan = {
  name: string;
  monthly: number;
  yearly: number;
  tag: string;
  blurb: string;
  features: string[];
  popular?: boolean;
  cta: string;
};

export const plans: Plan[] = [
  { name: "Starter", monthly: 0, yearly: 0, tag: "Mulai dari nol", blurb: "Untuk creator yang baru konsisten.", features: ["3 channel sosial", "30 post / bulan", "Kalender konten", "Link in Bio dasar", "Analitik 7 hari"], cta: "Mulai Gratis" },
  { name: "Pro", monthly: 99000, yearly: 82500, tag: "Paling populer", blurb: "Untuk creator & brand yang tumbuh cepat.", features: ["10 channel sosial", "Scheduling tanpa batas", "AI Caption Bahasa Indonesia", "Analitik lengkap + laporan", "Content Library", "Link in Bio pro"], popular: true, cta: "Coba Pro 14 Hari" },
  { name: "Business", monthly: 249000, yearly: 207500, tag: "Untuk tim & agensi", blurb: "Skala besar, approval rapi, brand aman.", features: ["Channel tanpa batas", "Tim, role & approval", "Komentar kolaborasi", "White-label laporan", "Prioritas support Indonesia"], cta: "Hubungi Tim Kami" },
];

export const features = [
  { icon: CalendarDays, title: "Smart Scheduling", desc: "Antrean otomatis memilih jam terbaik untuk tiap platform. Atur sekali, Postinger yang bekerja.", visual: "Sen 09.00 • IG Reels", color: "#7C5CFF" },
  { icon: Sparkles, title: "AI Caption Indonesia", desc: "Caption, hashtag, dan hook yang terasa lokal — dalam satu klik, bukan satu jam.", visual: "Hook baru: 3 ide siap pakai", color: "#FF6B6B" },
  { icon: Layers, title: "Semua Platform", desc: "Instagram, TikTok, Facebook, X, LinkedIn, dan YouTube Shorts dalam satu dashboard.", visual: "6 platform • 1 antrean", color: "#0B0B1A" },
  { icon: ChartColumn, title: "Analitik Real-time", desc: "Insight yang mudah dibaca: apa yang naik, apa yang perlu diubah minggu ini.", visual: "+38% engagement", color: "#5B3DF5" },
  { icon: Users, title: "Kolaborasi Tim", desc: "Approval, role, dan komentar di dalam konten. Tidak ada lagi revisi lewat chat.", visual: "Disetujui • Rani", color: "#FF6B6B" },
  { icon: LinkHorizontal, title: "Link in Bio & Library", desc: "Satu tautan untuk semua penawaran, plus semua aset konten tersimpan rapi.", visual: "postinger.id/kamu", color: "#7C5CFF" },
];

export const steps = [
  { n: "01", icon: LinkHorizontal, t: "Hubungkan Akun", d: "Sambungkan Instagram, TikTok, dan platform lain dalam 2 menit dengan koneksi resmi.", tag: "2 menit" },
  { n: "02", icon: Sparkles, t: "Buat & Jadwalkan", d: "Tulis draf, minta AI bantu caption dan hashtag, lalu atur jadwal terbaikmu.", tag: "AI bantu" },
  { n: "03", icon: ChartColumn, t: "Posting Otomatis & Pantau", d: "Postinger mempublikasikan tepat waktu, lalu menampilkan insight yang bisa langsung dipakai.", tag: "Otomatis" },
];

export const faqs = [
  { q: "Apakah Postinger bisa untuk TikTok?", a: "Bisa. Kamu bisa menjadwalkan video TikTok, Reels, Shorts, feed, dan post teks dari satu antrean. Setiap platform tetap memakai format dan durasi terbaiknya." },
  { q: "Apakah saya perlu kartu kredit untuk mulai?", a: "Tidak. Uji coba 14 hari tidak meminta kartu kredit. Kamu bisa mulai dengan paket Starter gratis, lalu naik ke Pro kapan pun sudah siap." },
  { q: "Bisakah saya batalkan kapan saja?", a: "Bisa. Batalkan dari pengaturan dalam dua klik. Akses Pro tetap aktif sampai akhir periode berjalan, tanpa biaya tersembunyi." },
  { q: "Apakah akun sosial media saya aman?", a: "Ya. Postinger memakai koneksi resmi tiap platform, enkripsi untuk token akun, dan kamu bisa mencabut akses kapan saja dari pengaturan." },
  { q: "Metode pembayaran apa saja yang tersedia?", a: "QRIS, transfer bank, kartu debit/kredit, dan e-wallet Indonesia. Semua tagihan dalam Rupiah, dengan invoice yang bisa diunduh." },
];

export const testimonials = [
  { initials: "AR", name: "Ayu Rahma", role: "Content Creator • Bandung", quote: "Dulu saya menghabiskan malam Minggu untuk jadwal konten. Sekarang satu sore selesai untuk seminggu. Engagement naik, burnout turun.", stars: 5 },
  { initials: "BP", name: "Bimo Prasetyo", role: "Owner Kopi • Yogyakarta", quote: "AI Caption-nya terasa seperti ditulis tim lokal, bukan diterjemahkan. Promo harian kami akhirnya konsisten dan pelanggan mulai hafal jadwalnya.", stars: 5 },
  { initials: "SM", name: "Sari Melati", role: "Social Media Manager • Agensi Jakarta", quote: "Approval klien jadi 10 menit, bukan 3 hari. Laporan white-label membuat agensi kami terlihat jauh lebih profesional di mata klien.", stars: 5 },
];

export const logos = ["SKALA STUDIO", "Kopi Nusantara", "DAILY DOSE", "Brand Lokal", "AGENSI KREATIF", "Ruang Rasa", "Tumbuh Co.", "Kala Studio"];

export const navLinks: [label: string, href: string][] = [
  ["Fitur", "#fitur"],
  ["Demo", "#demo"],
  ["Cara Kerja", "#cara-kerja"],
  ["Harga", "#harga"],
  ["Testimoni", "#testimoni"],
  ["FAQ", "#faq"],
];

export const stats = [
  { value: 12.4, suffix: "rb+", label: "pengguna aktif di Indonesia", decimals: 1 },
  { value: 4.9, suffix: "/5", label: "rating dari ribuan ulasan", decimals: 1 },
  { value: 2.1, suffix: "jt", label: "post terjadwal lewat Postinger", decimals: 1 },
  { value: 38, suffix: "%", label: "rata-rata growth engagement", decimals: 0 },
];

export const heroWeek = [
  { n: "9", c: "bg-[#7C5CFF]", l: "IG" },
  { n: "10", c: "bg-[#FF6B6B]", l: "TikTok" },
  { n: "11", c: "bg-[#0B0B1A]", l: "X" },
  { n: "12", c: "bg-[#C6F24E]", l: "YT" },
  { n: "13", c: "bg-[#7C5CFF]", l: "IG" },
  { n: "14", c: "bg-[#FF6B6B]", l: "FB" },
  { n: "15", c: "bg-[#5B3DF5]", l: "LI" },
];

export const weekDays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export const demoCalendar: [day: string, type: string, color: string, title: string][] = [
  ["Sen 14", "Reels", "#7C5CFF", "Tips kopi pagi"],
  ["Sel 15", "TikTok", "#FF6B6B", "Behind the scenes"],
  ["Rab 16", "Carousel", "#C6F24E", "Menu baru minggu ini"],
  ["Kam 17", "Shorts", "#0B0B1A", "Review pelanggan"],
  ["Jum 18", "Feed", "#7C5CFF", "Promo Jumat"],
  ["Sab 19", "TikTok", "#FF6B6B", "Story brand"],
  ["Min 20", "LinkedIn", "#5B3DF5", "Cerita founder"],
];

export const demoQueue: [time: string, platform: string, title: string, status: string][] = [
  ["09.00", "Instagram Reels", "Tips kopi pagi", "Siap tayang"],
  ["12.30", "TikTok", "Behind the scenes", "Menunggu approval"],
  ["19.30", "YouTube Shorts", "Review pelanggan", "Siap tayang"],
  ["20.00", "Facebook", "Promo akhir pekan", "Draf"],
];

export const comparison: [label: string, external: boolean][] = [
  ["Harga dalam Rupiah", false],
  ["Support Bahasa Indonesia", false],
  ["AI Caption Bahasa Indonesia", false],
  ["Pembayaran QRIS / Transfer", false],
  ["Scheduling semua platform", true],
];

export function formatIDR(n: number) {
  if (n === 0) return "Rp 0";
  return `Rp ${Math.round(n / 1000)}rb`;
}
