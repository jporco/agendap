export function Startup({
  error,
  onRetry,
}: {
  error?: string;
  onRetry: () => void;
}) {
  return (
    <main className="startup-screen" role="status" aria-busy={!error}>
      <h1>.Com Informática · Agenda</h1>
      <h2>Carregando agenda…</h2>
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <button className="button secondary" onClick={onRetry}>
            Tentar novamente
          </button>
        </div>
      ) : (
        <div className="startup-recovery">
          <p>
            Se esta tela permanecer, confira a conexão e recarregue a página.
          </p>
          <a href="">Recarregar página</a>
        </div>
      )}
    </main>
  );
}
