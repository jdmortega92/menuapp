export default function Home() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        background: 'var(--bg-primary)',
      }}
    >
      <div style={{ textAlign: 'center' }}>
        <h1
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: '32px',
            fontWeight: 600,
            color: 'var(--text-primary)',
            letterSpacing: '-0.5px',
          }}
        >
          Menu
          <span style={{ color: 'var(--color-accent)' }}>App</span>
        </h1>
        <p
          style={{
            fontSize: '14px',
            color: 'var(--text-secondary)',
            marginTop: '6px',
          }}
        >
          Próximamente
        </p>
      </div>
    </div>
  )
}
