import {
  CalendarDays,
  Clock3,
  ImageUp,
  Layers,
  LinkHorizontal,
  ShieldCheck,
} from "@lucide/astro";

export type Plan = {
  name: string;
  monthly: number | null;
  yearly: number | null;
  tag: string;
  blurb: string;
  features: string[];
  popular?: boolean;
  cta: string;
  comingSoon?: boolean;
};

export const plans: Plan[] = [
  {
    name: "Gratis (MVP)",
    monthly: 0,
    yearly: 0,
    tag: "Tersedia sekarang",
    blurb: "Untuk creator dan UMKM yang mulai menjadwalkan konten.",
    features: [
      "Hingga 3 akun per platform (YouTube, Instagram, Facebook, TikTok)",
      "Jadwal konten tanpa batas bulanan",
      "Batas publikasi harian per akun: YouTube 2, Instagram 5, Facebook 5, TikTok 3",
      "Jadwalkan atau terbitkan sekarang",
      "Upload 1 media (gambar/video) atau posting teks Facebook",
      "Status antrian & error per platform",
    ],
    cta: "Mulai Gratis",
  },
  {
    name: "Pro",
    monthly: null,
    yearly: null,
    tag: "Segera hadir",
    blurb: "Paket berbayar sedang disiapkan. Fokus MVP saat ini: penjadwalan yang andal.",
    features: [
      "Kuota & akun lebih banyak",
      "Fitur lanjutan setelah validasi kebutuhan",
      "Harga akan diumumkan saat siap",
    ],
    comingSoon: true,
    cta: "Ikuti info rilis",
  },
  {
    name: "Business",
    monthly: null,
    yearly: null,
    tag: "Segera hadir",
    blurb: "Untuk tim/agensi setelah fondasi MVP stabil.",
    features: [
      "Kebutuhan tim & operasional lanjutan",
      "Akan diumumkan setelah MVP tervalidasi",
    ],
    comingSoon: true,
    cta: "Ikuti info rilis",
  },
];

export const features = [
  { icon: CalendarDays, title: "Jadwalkan atau Terbitkan Sekarang", desc: "Tulis caption, pilih akun tujuan, lalu jadwalkan sesuai zona waktu atau proses sekarang.", visual: "Jadwal / terbitkan sekarang", color: "#7C5CFF" },
  { icon: Layers, title: "4 Platform dalam Satu Alur", desc: "Kelola posting ke YouTube, Instagram, Facebook, dan TikTok dari satu dashboard.", visual: "4 platform • 1 alur", color: "#0B0B1A" },
  { icon: ImageUp, title: "Upload Media Aman", desc: "Upload 1 gambar atau video dengan validasi tipe/ukuran sebelum diproses, sesuai aturan tiap platform.", visual: "JPG/PNG/WebP/MP4/MOV/WebM", color: "#FF6B6B" },
  { icon: Clock3, title: "Antrian & Status Jelas", desc: "Lihat status terjadwal, diproses, terbit, atau gagal beserta detail error per target platform.", visual: "Status per target", color: "#5B3DF5" },
  { icon: ShieldCheck, title: "Koneksi Akun Resmi", desc: "Hubungkan akun lewat OAuth resmi platform. Token disimpan terenkripsi dan bisa dicabut kapan saja.", visual: "OAuth + token terenkripsi", color: "#0B0B1A" },
  { icon: LinkHorizontal, title: "Zona Waktu Indonesia", desc: "Jadwalkan posting dengan WIB, WITA, atau WIT agar waktu tayang sesuai audiensmu.", visual: "WIB / WITA / WIT", color: "#7C5CFF" },
];

export const steps = [
  { n: "01", icon: LinkHorizontal, t: "Hubungkan Akun", d: "Sambungkan akun YouTube, Instagram, Facebook, atau TikTok lewat koneksi resmi.", tag: "OAuth resmi" },
  { n: "02", icon: CalendarDays, t: "Buat & Jadwalkan", d: "Tulis caption, pilih media bila perlu, atur waktu, lalu pilih akun tujuan.", tag: "Manual & jelas" },
  { n: "03", icon: Clock3, t: "Terbit & Pantau", d: "Postinger memproses posting sesuai jadwal dan menampilkan status hasilnya per platform.", tag: "Status transparan" },
];

export const faqs = [
  { q: "Apakah Postinger gratis?", a: "Ya. Paket Gratis MVP bisa dipakai tanpa kartu kredit." },
  { q: "Berapa akun sosial media yang bisa saya hubungkan?", a: "Hingga 3 akun per platform yang didukung (YouTube, Instagram, Facebook, TikTok). Batas ini dihitung terpisah untuk setiap platform." },
  { q: "Apakah ada batas jadwal bulanan?", a: "Tidak ada batas bulanan untuk membuat jadwal konten. Kamu tetap perlu memperhatikan batas publikasi harian per akun dan batas dari platform tujuan." },
  { q: "Berapa banyak posting yang bisa dipublikasikan per hari?", a: "Batas publikasi harian dihitung per akun terhubung: YouTube 2/akun/hari, Instagram 5/akun/hari, Facebook 5/akun/hari, TikTok 3/akun/hari. Jadwal tanpa batas bulanan tidak berarti publikasi harian tanpa batas." },
  { q: "Apa yang terjadi saat batas harian tercapai?", a: "Postingan yang tidak bisa dipublikasikan karena batas harian akan ditunda dengan status yang jelas, lalu bisa diproses saat kuota tersedia. Batas internal Postinger berbeda dari batas/rate limit resmi platform." },
  { q: "Apakah akun sosial media saya aman?", a: "Koneksi akun memakai OAuth resmi platform. Token akses disimpan terenkripsi di sistem dan kamu bisa mencabut koneksi akun dari dashboard." },
];

export const testimonials = [
  { initials: "KR", name: "Kreator Lokal", role: "Creator", quote: "Saya butuh tempat sederhana untuk menjadwalkan konten tanpa pindah-pindah aplikasi. Alur jadwal dan statusnya jelas.", stars: 5 },
  { initials: "UM", name: "Pelaku UMKM", role: "Pemilik usaha", quote: "Yang penting buat saya: bisa pilih akun, atur waktu, dan tahu postingnya berhasil atau gagal.", stars: 5 },
  { initials: "SM", name: "Pengelola Sosial Media", role: "Freelancer", quote: "Tampilan antriannya membantu melihat target platform mana yang sudah terbit dan mana yang perlu dicek.", stars: 5 },
];

export const logos = ["YouTube", "Instagram", "Facebook", "TikTok", "WIB", "WITA", "WIT", "MVP"];

export const navLinks: [label: string, href: string][] = [
  ["Fitur", "#fitur"],
  ["Cara Kerja", "#cara-kerja"],
  ["Harga", "#harga"],
  ["FAQ", "#faq"],
];

export const stats = [
  { value: 4, suffix: "", label: "platform didukung di MVP", decimals: 0 },
  { value: 3, suffix: "", label: "akun per platform (Gratis)", decimals: 0 },
  { value: 0, suffix: "", label: "batas bulanan jadwal (tanpa kuota)", decimals: 0 },
  { value: 3, suffix: "", label: "zona waktu Indonesia (WIB/WITA/WIT)", decimals: 0 },
];

export const heroWeek = [
  { n: "9", c: "bg-[#7C5CFF]", l: "IG" },
  { n: "10", c: "bg-[#FF6B6B]", l: "TikTok" },
  { n: "11", c: "bg-[#0B0B1A]", l: "FB" },
  { n: "12", c: "bg-[#C6F24E]", l: "YT" },
  { n: "13", c: "bg-[#7C5CFF]", l: "IG" },
  { n: "14", c: "bg-[#FF6B6B]", l: "TikTok" },
  { n: "15", c: "bg-[#0B0B1A]", l: "FB" },
];

export const weekDays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export const demoCalendar: [day: string, type: string, color: string, title: string][] = [
  ["Sen 14", "IG", "#7C5CFF", "Tips kopi pagi"],
  ["Sel 15", "TikTok", "#FF6B6B", "Behind the scenes"],
  ["Rab 16", "IG", "#7C5CFF", "Menu baru minggu ini"],
  ["Kam 17", "YouTube", "#C6F24E", "Review pelanggan"],
  ["Jum 18", "FB", "#0B0B1A", "Promo Jumat"],
  ["Sab 19", "TikTok", "#FF6B6B", "Story brand"],
  ["Min 20", "YouTube", "#C6F24E", "Cerita founder"],
];

export const demoQueue: [time: string, platform: string, title: string, status: string][] = [
  ["09.00", "Instagram", "Tips kopi pagi", "Terjadwal"],
  ["12.30", "TikTok", "Behind the scenes", "Diproses"],
  ["15.00", "YouTube", "Review pelanggan", "Terbit"],
  ["19.30", "Facebook", "Promo akhir pekan", "Gagal (cek detail)"],
];

export const comparison: [label: string, external: boolean][] = [
  ["Jadwalkan ke YouTube/Instagram/Facebook/TikTok", true],
  ["Zona waktu WIB/WITA/WIT", false],
  ["Status antrian & error per target", false],
  ["OAuth resmi + token terenkripsi", true],
  ["Harga dalam Rupiah & paket gratis MVP", false],
];

export function formatIDR(n: number) {
  if (n === 0) return "Rp 0";
  return `Rp ${Math.round(n / 1000)}rb`;
}
