import {
  Bot,
  CircleCheck,
  Clock3,
  FileSpreadsheet,
  ImageUp,
  Layers,
  LinkHorizontal,
  Puzzle,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
} from "@lucide/astro";

export type Plan = {
  id: "free" | "plus" | "pro";
  name: string;
  monthly: number;
  tag: string;
  trialNote: string;
  blurb: string;
  features: string[];
  popular?: boolean;
  cta: string;
};

export const plans: Plan[] = [
  {
    id: "free",
    name: "Free",
    monthly: 0,
    tag: "Gratis Selamanya",
    trialNote: "Gratis selamanya. Tanpa kartu kredit.",
    blurb: "Untuk kreator dan bisnis yang baru mulai menjadwalkan konten.",
    features: [
      "1 anggota (termasuk owner)",
      "5 akun media sosial",
      "10 publikasi/hari • 100/bulan",
      "30 publikasi terjadwal aktif",
      "30 kredit AI/bulan",
      "5.000 permintaan API/bulan",
      "Penyimpanan media 500 MB",
    ],
    cta: "Mulai Gratis",
  },
  {
    id: "plus",
    name: "Plus",
    monthly: 149000,
    tag: "Paling Populer",
    trialNote: "Uji coba gratis 14 hari.",
    blurb: "Untuk kreator profesional, freelancer, UMKM, dan tim yang ingin meningkatkan produktivitas.",
    features: [
      "3 anggota tim",
      "10 akun media sosial • 3 workspace",
      "100 publikasi/hari • 3.000/bulan",
      "300 publikasi terjadwal aktif",
      "300 kredit AI/bulan",
      "30.000 permintaan API/bulan",
      "Penyimpanan media 5 GB",
    ],
    popular: true,
    cta: "Coba Gratis 14 Hari",
  },
  {
    id: "pro",
    name: "Pro",
    monthly: 299000,
    tag: "Untuk Tim Profesional",
    trialNote: "Uji coba gratis 14 hari.",
    blurb: "Untuk agensi dan tim marketing yang mengelola banyak akun, brand, dan konten.",
    features: [
      "10 anggota tim",
      "25 akun media sosial • 10 workspace",
      "300 publikasi/hari • 9.000/bulan",
      "1.000 publikasi terjadwal aktif",
      "1.000 kredit AI/bulan",
      "100.000 permintaan API/bulan",
      "Penyimpanan media 20 GB",
    ],
    cta: "Coba Gratis 14 Hari",
  },
];

export type PlanComparisonRow = {
  feature: string;
  free: string;
  plus: string;
  pro: string;
};

export const planComparison: PlanComparisonRow[] = [
  { feature: "Harga bulanan", free: "Rp 0", plus: "Rp 149.000", pro: "Rp 299.000" },
  { feature: "Harga tahunan", free: "Rp 0", plus: "Rp 1.490.000", pro: "Rp 2.990.000" },
  { feature: "Uji coba gratis", free: "Gratis selamanya", plus: "14 hari", pro: "14 hari" },
  { feature: "Anggota tim (termasuk owner)", free: "1", plus: "3", pro: "10" },
  { feature: "Akun media sosial", free: "5", plus: "10", pro: "25" },
  { feature: "Akun per platform", free: "3", plus: "5", pro: "10" },
  { feature: "Workspace", free: "1", plus: "3", pro: "10" },
  { feature: "Publikasi harian", free: "10", plus: "100", pro: "300" },
  { feature: "Publikasi bulanan", free: "100", plus: "3.000", pro: "9.000" },
  { feature: "Publikasi terjadwal aktif", free: "30", plus: "300", pro: "1.000" },
  { feature: "Kredit AI / bulan", free: "30", plus: "300", pro: "1.000" },
  { feature: "Penyimpanan media", free: "500 MB", plus: "5 GB", pro: "20 GB" },
  { feature: "API key", free: "5", plus: "5", pro: "10" },
  { feature: "Permintaan API / bulan", free: "5.000", plus: "30.000", pro: "100.000" },
  { feature: "Akses REST API & MCP", free: "✓", plus: "✓", pro: "✓" },
  { feature: "4 platform aktif (Threads & Pinterest segera)", free: "✓", plus: "✓", pro: "✓" },
  { feature: "Analitik dasar", free: "✓", plus: "✓", pro: "✓" },
];

export const features = [
  {
    icon: Layers,
    title: "4 Platform Aktif dalam Satu Alur",
    desc: "Kelola posting ke YouTube, Instagram, Facebook, dan TikTok dari satu dashboard. Threads dan Pinterest segera hadir setelah persetujuan platform.",
    visual: "YT • IG • FB • TikTok • Threads (soon) • Pinterest (soon)",
    color: "#0B0B1A",
  },
  {
    icon: Sparkles,
    title: "AI Caption & Template Generator",
    desc: "Buat caption, hashtag, dan template siap pakai dalam Bahasa Indonesia atau Inggris dengan 4 gaya bahasa.",
    visual: "Santai • Profesional • Promosi • Informatif",
    color: "#7C5CFF",
  },
  {
    icon: ImageUp,
    title: "Carousel, Import URL & Media Library",
    desc: "Upload carousel hingga 10 item untuk Instagram & Pinterest, atau impor gambar/video langsung dari URL.",
    visual: "Carousel 10 item • Import URL",
    color: "#FF6B6B",
  },
  {
    icon: CircleCheck,
    title: "Draft & Team Approval",
    desc: "Simpan sebagai draft, ajukan review ke tim, lalu setujui atau revisi sebelum konten dijadwalkan tayang.",
    visual: "Draft → Pending Approval → Terjadwal",
    color: "#5B3DF5",
  },
  {
    icon: FileSpreadsheet,
    title: "Bulk CSV & Analitik Performa",
    desc: "Jadwalkan hingga 20 posting sekaligus lewat CSV (termasuk draft & approval) dan pantau performa tiap akun.",
    visual: "Bulk 20 baris CSV • Sync Analitik",
    color: "#0B0B1A",
  },
  {
    icon: ShieldCheck,
    title: "OAuth Resmi & Zona Waktu Indonesia",
    desc: "Token disimpan terenkripsi dan bisa dicabut kapan saja. Jadwalkan tepat waktu dalam WIB, WITA, atau WIT.",
    visual: "OAuth Terenkripsi • WIB / WITA / WIT",
    color: "#7C5CFF",
  },
];

export const aiClients = [
  "Claude",
  "ChatGPT",
  "Cursor",
  "Hermes",
  "n8n",
  "MCP & REST API Agents",
];

export const aiDashboardPoints = [
  "Generate caption & hashtag otomatis dari topik singkat",
  "Pilih Bahasa Indonesia atau Inggris dengan 4 gaya (santai, profesional, promosi, informatif)",
  "Simpan hasil AI jadi template reusable di Pengaturan & Composer",
  "Atur panjang output (ringkas, sedang, atau detail) sesuai platform",
];

export const aiMcpCapabilities = [
  "Hubungkan aman lewat MCP OAuth 2.1 (PKCE) atau Workspace REST API",
  "AI bisa membaca kalender konten, daftar akun, dan analitik performa",
  "Buat draft, impor media dari URL, atau jadwalkan ke 6 platform langsung dari chat",
  "Dukung alur tim: ajukan approval, setujui, atau tolak posting lewat AI agent",
];

export type EcosystemApp = {
  icon: typeof Terminal;
  name: string;
  status: string;
  desc: string;
  note: string;
  accent: string;
};

export const ecosystemApps: EcosystemApp[] = [
  {
    icon: Smartphone,
    name: "Web App & PWA Mobile",
    status: "Tersedia sekarang",
    desc: "Install langsung di HP atau desktop sebagai PWA, lengkap dengan Web Share Target untuk kirim media langsung ke composer.",
    note: "Buka app.postinger.id lalu pilih Tambah ke Layar Utama.",
    accent: "#7C5CFF",
  },
  {
    icon: Puzzle,
    name: "Ekstensi Chrome",
    status: "Segera di Chrome Web Store",
    desc: "Simpan ide, gambar, dan kutipan dari halaman web mana saja lalu jadwalkan atau simpan ke draft tanpa pindah tab.",
    note: "Paket ekstensi Chrome sedang disiapkan untuk rilis publik.",
    accent: "#0B0B1A",
  },
  {
    icon: Puzzle,
    name: "Ekstensi Firefox",
    status: "Segera di Firefox Add-ons",
    desc: "Akses cepat composer, antrian, draft, dan team approval langsung dari sidebar atau klik kanan di Firefox.",
    note: "Paket add-on Firefox sedang disiapkan untuk rilis publik.",
    accent: "#FF6B6B",
  },
  {
    icon: Terminal,
    name: "Postinger CLI (@postinger/cli)",
    status: "Segera Rilis Publik",
    desc: "Kelola akun, upload media, buat draft, approval tim, dan jadwalkan posting langsung dari terminal dengan OAuth 2.1.",
    note: "Panduan instalasi & rilis binary akan ditautkan setelah publikasi.",
    accent: "#5B3DF5",
  },
];

export const steps = [
  { n: "01", icon: LinkHorizontal, t: "Hubungkan Akun & AI", d: "Sambungkan akun sosial media lewat OAuth resmi. Opsional: hubungkan Claude, ChatGPT, Cursor, Hermes, atau n8n via MCP.", tag: "OAuth 2.1 resmi" },
  { n: "02", icon: Bot, t: "Buat Manual atau Dibantu AI", d: "Tulis caption sendiri, pakai AI Caption & Template, impor CSV/URL, atau minta AI agent menyiapkan draft & approval tim.", tag: "Dashboard / AI / Ekstensi" },
  { n: "03", icon: Clock3, t: "Terbit & Pantau Hasilnya", d: "Postinger memproses jadwal di WIB/WITA/WIT, menampilkan status per target, dan menyinkronkan analitik konten.", tag: "Status & analitik jelas" },
];

export const faqs = [
  { q: "Apakah Postinger gratis?", a: "Ya. Paket Free gratis selamanya tanpa kartu kredit. Anda bisa mengelola 5 akun media sosial dengan kuota 10 publikasi per hari dan 100 publikasi per bulan. Untuk kuota lebih besar dan fitur tim, tersedia paket Plus dan Pro dengan uji coba gratis 14 hari." },
  { q: "Apa bedanya publikasi dengan posting?", a: "Satu publikasi dihitung per akun media sosial tujuan. Contoh: satu konten yang dipublikasikan ke Instagram, Facebook, TikTok, dan YouTube dihitung sebagai 4 publikasi." },
  { q: "AI client dan agent apa saja yang didukung?", a: "Postinger mendukung integrasi melalui MCP Server (OAuth 2.1) dan Workspace REST API untuk Claude, ChatGPT, Cursor, Hermes, n8n, serta AI agent atau workflow automation lainnya." },
  { q: "Platform sosial media apa saja yang bisa dihubungkan?", a: "Saat ini tersedia YouTube, Instagram, Facebook, dan TikTok. Threads dan Pinterest sudah didukung secara teknis tetapi belum dibuka untuk koneksi baru sampai persetujuan provider selesai. Paket Free mendukung hingga 5 akun (maks. 3 per platform), Plus 10 akun (maks. 5 per platform), dan Pro 25 akun (maks. 10 per platform)." },
  { q: "Bagaimana cara kerja uji coba gratis?", a: "Uji coba Plus atau Pro berlaku 14 hari tanpa kartu kredit. Saat uji coba berakhir tanpa langganan berbayar, akun Anda kembali ke paket Free tanpa kehilangan data." },
  { q: "Bagaimana jika kuota saya habis?", a: "Anda tetap bisa mengelola konten yang sudah ada. Untuk menambah kuota publikasi, AI, API, atau penyimpanan, Anda bisa upgrade paket kapan saja dari halaman Pengaturan." },
  { q: "Apakah akun sosial media dan koneksi AI saya aman?", a: "Ya. Koneksi platform memakai OAuth resmi dengan token terenkripsi, sedangkan koneksi AI MCP & CLI memakai OAuth 2.1 (PKCE) dengan layar persetujuan yang bisa dicabut kapan saja." },
];

export const testimonials = [
  { initials: "KR", name: "Kreator Lokal", role: "Creator Multi-Platform", quote: "Sekarang cukup satu tempat untuk jadwalkan Reels, TikTok, Threads, dan Pinterest sekaligus. AI Caption-nya juga pas untuk gaya bahasa Indonesia.", stars: 5 },
  { initials: "UM", name: "Pelaku UMKM", role: "Pemilik Usaha", quote: "Bisa upload carousel produk, impor CSV mingguan, dan tinggal cek status mana yang sudah terbit. Hemat banyak waktu operasional.", stars: 5 },
  { initials: "AG", name: "Tim Agensi Konten", role: "Social Media Lead", quote: "Alur Draft ke Approval membuat tim lebih rapi sebelum konten tayang. Integrasi MCP-nya juga memudahkan AI bantu siapkan kalender konten.", stars: 5 },
];

export const logos = [
  "YouTube",
  "Instagram",
  "Facebook",
  "TikTok",
  "Threads",
  "Pinterest",
  "AI Caption",
  "MCP OAuth 2.1",
  "WIB / WITA / WIT",
];

export const navLinks: [label: string, href: string][] = [
  ["Fitur", "#fitur"],
  ["AI & MCP", "#ai-integrasi"],
  ["Cara Kerja", "#cara-kerja"],
  ["Harga", "#harga"],
  ["FAQ", "#faq"],
];

export const stats = [
  { value: 4, suffix: "", label: "platform aktif saat ini (Threads & Pinterest segera hadir)", decimals: 0 },
  { value: 5, suffix: "", label: "akun sosial media di paket Free (hingga 20 di Pro)", decimals: 0 },
  { value: 14, suffix: " hari", label: "uji coba gratis untuk paket Plus & Pro", decimals: 0 },
  { value: 13, suffix: "+", label: "tools MCP & AI untuk automasi konten", decimals: 0 },
];

export const heroWeek = [
  { n: "9", c: "bg-[#7C5CFF]", l: "IG" },
  { n: "10", c: "bg-[#FF6B6B]", l: "TikTok" },
  { n: "11", c: "bg-[#0B0B1A]", l: "Threads" },
  { n: "12", c: "bg-[#C6F24E] text-[#0B0B1A]", l: "YT" },
  { n: "13", c: "bg-[#7C5CFF]", l: "Pin" },
  { n: "14", c: "bg-[#FF6B6B]", l: "FB" },
  { n: "15", c: "bg-[#0B0B1A]", l: "IG" },
];

export const weekDays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export const demoCalendar: [day: string, type: string, color: string, title: string][] = [
  ["Sen 14", "IG Carousel", "#7C5CFF", "5 tips kopi pagi"],
  ["Sel 15", "TikTok", "#FF6B6B", "Behind the scenes"],
  ["Rab 16", "Threads", "#0B0B1A", "Diskusi menu baru"],
  ["Kam 17", "YouTube", "#5B3DF5", "Review pelanggan"],
  ["Jum 18", "Pinterest", "#E60023", "Moodboard promo"],
  ["Sab 19", "Facebook", "#1877F2", "Promo akhir pekan"],
  ["Min 20", "AI Draft", "#7C5CFF", "Ringkasan mingguan"],
];

export const demoQueue: [time: string, platform: string, title: string, status: string][] = [
  ["09.00", "Instagram Carousel", "5 tips kopi pagi (4 slide)", "Terjadwal"],
  ["12.30", "Threads + TikTok", "Diskusi menu baru", "Menunggu Approval"],
  ["15.00", "YouTube", "Review pelanggan", "Terbit"],
  ["19.30", "Pinterest", "Moodboard promo Jumat", "Draft"],
];

export const demoAiSteps: [actor: string, badge: string, text: string][] = [
  ["Prompt di Claude / Cursor / n8n", "MCP OAuth 2.1", "“Cek slot kosong minggu ini, buatkan 2 draft caption promosi kopi untuk Instagram & Threads, lalu ajukan approval tim.”"],
  ["Postinger MCP Tools", "13+ Tools", "Memanggil get_content_calendar → generate_caption → create_draft → submit_post_for_approval."],
  ["Hasil di Dashboard", "Siap Review", "2 draft tersimpan dengan status Menunggu Approval, siap disetujui editor dan tayang otomatis di jam optimal WIB."],
];

export const comparison: [label: string, external: boolean][] = [
  ["6 Platform (YT, IG, FB, TikTok, Threads, Pinterest)", true],
  ["AI Caption & Template Bahasa Indonesia + Inggris", false],
  ["Integrasi MCP OAuth 2.1 (Claude, ChatGPT, Cursor, Hermes, n8n)", false],
  ["Draft, Team Approval, Bulk CSV & Carousel 10 Item", true],
  ["Zona waktu WIB / WITA / WIT & paket gratis lengkap", false],
];

export function formatIDR(n: number) {
  if (n === 0) return "Rp 0";
  return `Rp ${Math.round(n / 1000)}rb`;
}
