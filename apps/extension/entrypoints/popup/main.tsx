import { render } from 'preact';

function PopupStub() {
  return (
    <main style={{ padding: '16px', fontFamily: 'system-ui, sans-serif', minWidth: '280px' }}>
      <h1 style={{ margin: '0 0 8px', fontSize: '16px' }}>Postinger</h1>
      <p style={{ margin: 0, fontSize: '13px', color: '#475569' }}>
        Extension workspace initialized.
      </p>
    </main>
  );
}

const root = document.getElementById('app');
if (root) {
  render(<PopupStub />, root);
}
