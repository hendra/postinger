// Midtrans + Xendit helpers — server only, use secrets from env
export const PLANS: Record<string,{name:string;price:number;label:string}> = {
  pro: { name:'Pro', price:99000, label:'Pro — Rp 99rb/bulan' },
  business: { name:'Business', price:249000, label:'Business — Rp 249rb/bulan' },
  pro_yearly: { name:'Pro Yearly', price:990000, label:'Pro Tahunan — Rp 990rb (2 bulan gratis)' },
};
export function midtransAuth(serverKey:string){ return 'Basic ' + btoa(serverKey + ':'); }
