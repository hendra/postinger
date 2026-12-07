import {
  DAILY_PUBLISH_LIMITS,
  FREE_TIER_QUOTAS,
  PHASE1_PLATFORMS,
  PLATFORM_LABELS,
} from '@postinger/shared';

export function FreeLimitsPanel() {
  const monthlyLabel =
    FREE_TIER_QUOTAS.maxScheduledPostsPerMonth === null
      ? 'Tanpa batas'
      : String(FREE_TIER_QUOTAS.maxScheduledPostsPerMonth);

  return (
    <section class="panel" style="margin-bottom:16px" aria-label="Konfigurasi limit paket gratis">
      <div class="panel-header">
        <div>
          <h2>Limit Paket Gratis (aktif)</h2>
          <p class="small">
            Konfigurasi dibaca dari paket shared saat ini. Batas internal Postinger tidak menggantikan batas resmi platform.
          </p>
        </div>
      </div>
      <div class="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Maks akun/user</th>
              <th>Batas publikasi/akun/hari</th>
              <th>Jadwal bulanan</th>
            </tr>
          </thead>
          <tbody>
            {PHASE1_PLATFORMS.map((platform) => (
              <tr key={platform}>
                <td>{PLATFORM_LABELS[platform]}</td>
                <td>{FREE_TIER_QUOTAS.maxAccountsPerPlatform}</td>
                <td>{DAILY_PUBLISH_LIMITS[platform]}</td>
                <td>{monthlyLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
