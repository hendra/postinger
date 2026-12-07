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
    blurb: "Untuk creator, UMKM, dan tim yang ingin jadwalkan konten dengan bantuan AI.",
    features: [
      "Hingga 3 akun per platform (YouTube, Instagram, Facebook, TikTok, Threads, Pinterest)",
      "Jadwal konten tanpa batas bulanan",
      "Batas publikasi harian per akun: YouTube 2, Instagram 5, Facebook 5, TikTok 3, Threads 5, Pinterest 5",
      "AI Caption & Template Generator (ID & EN, 4 gaya bahasa)",
      "Integrasi MCP OAuth 2.1 & REST API (Claude, ChatGPT, Cursor, Hermes, n8n, dll.)",
      "Carousel hingga 10 item (IG & Pinterest), Import URL, & Bulk CSV (20 baris)",
      "Draft, Team Approval, Analitik, dan status antrian per platform",
    ],
    cta: "Mulai Gratis",
  },
  {
    name: "Pro",
    monthly: null,
    yearly: null,
    tag: "Segera hadir",
    blurb: "Paket berbayar sedang disiapkan. Fokus MVP saat ini: penjadwalan & integrasi AI yang andal.",
    features: [
      "Kuota & akun lebih banyak per platform",
      "Batas upload & analitik lanjutan",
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
    blurb: "Untuk tim/agensi dengan volume konten tinggi dan multi-workspace.",
    features: [
      "Kebutuhan tim, approval, & operasional lanjutan",
      "Akan diumumkan setelah MVP tervalidasi",
    ],
    comingSoon: true,
    cta: "Ikuti info rilis",
  },
];

export const features = [
  {
    icon: Layers,
    title: "6 Platform dalam Satu Alur",
    desc: "Kelola posting ke YouTube, Instagram, Facebook, TikTok, Threads, dan Pinterest dari satu dashboard.",
    visual: "YT • IG • FB • TikTok • Threads • Pinterest",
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
  { q: "Apakah Postinger gratis?", a: "Ya. Paket Gratis MVP bisa dipakai tanpa kartu kredit, termasuk AI Caption, integrasi MCP/API, 6 platform, dan alur draft/approval." },
  { q: "AI client dan agent apa saja yang didukung?", a: "Postinger mendukung integrasi melalui MCP Server (OAuth 2.1) dan Workspace REST API untuk Claude, ChatGPT, Cursor, Hermes, n8n, serta AI agent atau workflow automation lainnya." },
  { q: "Platform sosial media apa saja yang bisa dihubungkan?", a: "Saat ini mendukung 6 platform: YouTube, Instagram, Facebook, TikTok, Threads, dan Pinterest. Paket Gratis memungkinkan hingga 3 akun per platform." },
  { q: "Apakah ada batas jadwal bulanan dan publikasi harian?", a: "Tidak ada batas bulanan untuk membuat jadwal konten. Batas publikasi harian dihitung per akun: YouTube 2/hari, Instagram 5/hari, Facebook 5/hari, TikTok 3/hari, Threads 5/hari, dan Pinterest 5/hari." },
  { q: "Bagaimana cara kerja Draft & Team Approval?", a: "Anggota tim bisa menyimpan posting sebagai Draft atau mengirimnya ke status Pending Approval. Admin/editor dapat meninjau dan menyetujui atau meminta revisi sebelum posting dijadwalkan tayang—baik di web app, ekstensi, CLI, maupun MCP." },
  { q: "Di mana saya bisa mengunduh CLI serta ekstensi Chrome & Firefox?", a: "Saat ini aplikasi web & PWA sudah aktif di app.postinger.id. Tautan publikasi resmi untuk Postinger CLI, Chrome Web Store, dan Firefox Add-ons akan segera ditambahkan begitu rilis publik tersedia." },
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
  { value: 6, suffix: "", label: "platform didukung (termasuk Threads & Pinterest)", decimals: 0 },
  { value: 3, suffix: "", label: "akun per platform (Gratis)", decimals: 0 },
  { value: 0, suffix: "", label: "batas bulanan jadwal (tanpa kuota)", decimals: 0 },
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
