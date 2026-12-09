mod admin;
mod api;
mod app;
mod auth;
mod canon;
mod config;
mod economy;
mod expedition;
mod far;
mod feed;
mod fog;
mod import;
mod layout;
mod letter;
mod mail;
mod markup;
mod scrobbling;
mod ship;
mod slice;
mod spectrum;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

/// A music universe: a canonical sky of artists and genres you explore through
/// real listening.
#[derive(Parser)]
#[command(version, about, long_about = None)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// Run the HTTP server.
    Serve,
    /// Build the canonical universe from an open data dump.
    #[command(subcommand)]
    Import(ImportCommand),
    /// Project the similarity graph into sky coordinates and cut the tile
    /// pyramid. Requires the similarity import to have run first.
    Layout(layout::build::Args),
    /// Cut a stored layout into the tile pyramid and the names written on it,
    /// without laying the sky out again.
    Tiles(layout::cut::Args),
    /// Cut the canon down to the brightest artists, for a stand too small to
    /// hold all of it. Requires the layout to have run first.
    Slice(slice::Args),
    /// Editions of the canon: the sky, sealed once it is built.
    #[command(subcommand)]
    Canon(CanonCommand),
    /// Read what ListenBrainz publishes every day, once, by hand. The server
    /// does this on its own every half hour.
    #[command(subcommand)]
    Feed(feed::Command),
    /// Who may read this stand's admin page.
    #[command(subcommand)]
    Admin(admin::Command),
}

#[derive(Subcommand)]
enum CanonCommand {
    /// Seal the current sky as the next edition of the canon, and record what
    /// changed since the edition before. Run at the end of the canon
    /// pipeline, after the layout and the tiles, and before cutting a slice.
    Seal,
    /// Carry people's progress into the newest edition: an id the canon merged
    /// becomes the star it merged into. Run at the end of filling a stand, and
    /// by the server whenever it starts; running it twice changes nothing.
    CarryOver,
}

#[derive(Subcommand)]
enum ImportCommand {
    /// Import artists, release groups and URL relationships from a full
    /// export of MusicBrainz (mbdump.tar.bz2).
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Musicbrainz(import::musicbrainz::Args),
    /// Import the artist similarity graph from the ListenBrainz relations
    /// dataset. Requires the MusicBrainz import to have run first.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Listenbrainz(import::listenbrainz::Args),
    /// Import how many people listen to each artist, and the similarity of
    /// artists by the people they share, from the statistics dump of a
    /// ListenBrainz full export. Read from the dump server as a stream and
    /// stopped after its first file. Requires the MusicBrainz import to have
    /// run first.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Listeners(import::listeners::Args),
    /// Import genres, styles and labels from the Discogs monthly XML dumps.
    /// Requires the MusicBrainz import to have run first: artists are joined
    /// through its `discogs` URL relationships.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Discogs(import::discogs::Args),
    /// Import biographical facts and influence links from the Wikidata dump.
    /// Requires the MusicBrainz import to have run first: entities are matched
    /// to the canon by their MusicBrainz id.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Wikidata(import::wikidata::Args),
    /// Import Wikipedia lead paragraphs, with their CC BY-SA attribution.
    /// Requires the Wikidata import to have run first: the article titles come
    /// from its sitelinks.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Wikipedia(import::wikipedia::Args),
    /// Import star spectra -- tempo, energy, mood -- from the AcousticBrainz
    /// dumps. Requires the MusicBrainz import to have run first, and a
    /// MusicBrainz full export to match recordings to artists.
    #[allow(clippy::doc_markdown, reason = "this text is user-facing --help output, not rustdoc")]
    Acousticbrainz(import::acousticbrainz::Args),
}

#[tokio::main]
async fn main() -> Result<()> {
    // First of all, because every command may reach out over TLS and ureq has
    // no provider of its own here. The only refusal is that one is installed
    // already, and nothing ran before this.
    #[expect(deprecated, reason = "sqlx and lettre are on ring too: the three move to aws-lc-rs together or not at all")]
    let _ = rustls::crypto::ring::default_provider().install_default();

    // Loaded before the logger so RUST_LOG can live in .env too. A missing
    // file is normal: in production the environment is set by the deployment.
    match dotenvy::dotenv() {
        Ok(_) | Err(dotenvy::Error::Io(_)) => {}
        Err(error) => return Err(error).context("failed to read .env"),
    }

    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("lyrid=info,tower_http=info")))
        .init();

    // Arguments first: `--help` and a mistyped command are answered without
    // a database, by a binary that has no environment yet.
    let cli = Cli::parse();
    let config = config::Config::from_env()?;

    match cli.command {
        // Running the binary with no arguments serves, which is what a
        // container image or a systemd unit expects.
        None | Some(Command::Serve) => serve(&config).await,
        Some(Command::Import(ImportCommand::Musicbrainz(args))) => {
            let pool = connect(&config).await?;
            import::musicbrainz::run(&pool, &args).await
        }
        Some(Command::Import(ImportCommand::Listenbrainz(args))) => {
            let pool = connect(&config).await?;
            import::listenbrainz::run(&pool, &args).await
        }
        Some(Command::Import(ImportCommand::Listeners(args))) => {
            let pool = connect(&config).await?;
            import::listeners::run(&pool, &feed::Dumps::new(&config.dumps_url), &args).await
        }
        Some(Command::Import(ImportCommand::Discogs(args))) => {
            let pool = connect(&config).await?;
            import::discogs::run(&pool, &args).await
        }
        Some(Command::Import(ImportCommand::Wikidata(args))) => {
            let pool = connect(&config).await?;
            import::wikidata::run(&pool, &args).await
        }
        Some(Command::Import(ImportCommand::Wikipedia(args))) => {
            let pool = connect(&config).await?;
            import::wikipedia::run(&pool, &args).await
        }
        Some(Command::Import(ImportCommand::Acousticbrainz(args))) => {
            let pool = connect(&config).await?;
            import::acousticbrainz::run(&pool, &args).await
        }
        Some(Command::Slice(args)) => {
            let pool = connect(&config).await?;
            slice::run(&pool, &args).await
        }
        Some(Command::Layout(args)) => {
            let pool = connect(&config).await?;
            layout::build::run(&pool, &args).await
        }
        Some(Command::Tiles(args)) => {
            let pool = connect(&config).await?;
            layout::cut::run(&pool, &args).await
        }
        Some(Command::Canon(CanonCommand::Seal)) => {
            let pool = connect(&config).await?;
            canon::run(&pool).await
        }
        Some(Command::Canon(CanonCommand::CarryOver)) => {
            let pool = connect(&config).await?;
            fog::run(&pool).await.context("failed to carry people's progress into the new canon")
        }
        Some(Command::Feed(command)) => {
            let pool = connect(&config).await?;
            feed::command(&pool, &config, &command).await
        }
        Some(Command::Admin(command)) => {
            let pool = connect(&config).await?;
            admin::run(&pool, &command).await
        }
    }
}

/// Opens the pool and brings the schema up to date. Every entry point does
/// this: an importer against an outdated schema fails in less obvious ways
/// than one that migrates first.
async fn connect(config: &config::Config) -> Result<PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&config.database_url)
        .await
        .context("failed to connect to PostgreSQL")?;
    sqlx::migrate!().run(&pool).await.context("failed to apply database migrations")?;
    Ok(pool)
}

async fn serve(config: &config::Config) -> Result<()> {
    // Built before the pool: a malformed SMTP URL should stop the server at
    // boot, in front of whoever deployed it, rather than on the first
    // registration in front of a user.
    let mailer = mail::Mailer::from_url(config.smtp_url.as_deref(), config.mail_from.clone())?;
    if matches!(mailer, mail::Mailer::Log) {
        tracing::warn!("no LYRID_SMTP_URL: confirmation, password-reset and weekly letters will be written to this log instead of sent");
    }

    let pool = connect(config).await?;

    let listener = TcpListener::bind(config.addr)
        .await
        .with_context(|| format!("failed to bind {}", config.addr))?;
    tracing::info!(version = env!("CARGO_PKG_VERSION"), addr = %config.addr, "lyrid listening");

    // The playable stars are read in the background as the server starts, so
    // the first person to press play does not wait for them.
    let dial = api::listening::Dial::default();
    tokio::spawn(dial.clone().warm(pool.clone()));

    // A stand filled by hand catches up here: a new edition of the canon may
    // have arrived since this server last ran. Nothing waits on it, and a
    // failure is only logged, since progress not carried yet is merely dark
    // until the next start.
    tokio::spawn({
        let pool = pool.clone();
        async move {
            if let Err(error) = fog::run(&pool).await {
                tracing::error!(%error, "failed to carry people's progress into the new canon");
            }
        }
    });

    // Linked accounts are read in the background for as long as the server
    // runs. Nothing waits on it: a person who wants their listening now has a
    // button for that, and the sky never asks.
    let listenbrainz = scrobbling::Client::new(&config.listenbrainz_url);
    tokio::spawn(scrobbling::run(pool.clone(), listenbrainz.clone()));

    // The weekly letters go out within an hour of a week's end, to those who
    // asked for them.
    tokio::spawn(letter::run(pool.clone(), mailer.clone(), config.public_url.clone()));

    // What ListenBrainz publishes every day -- everyone's listening, and the
    // releases out around today -- is read in the background too. Like the
    // listening reader, nothing a visitor does waits on it.
    tokio::spawn(feed::run(
        pool.clone(),
        feed::Sources {
            dumps: feed::Dumps::new(&config.dumps_url),
            listenbrainz: listenbrainz.clone(),
        },
    ));

    let state = app::AppState {
        pool,
        secure_cookie: config.secure_cookie,
        public_url: config.public_url.clone(),
        mailer,
        dial,
        shapes: far::Shapes::default(),
        listenbrainz,
    };

    axum::serve(listener, app::router(state, config.static_dir.as_deref()))
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("server error")?;
    Ok(())
}

async fn shutdown_signal() {
    if let Err(error) = tokio::signal::ctrl_c().await {
        tracing::error!(%error, "failed to install the shutdown signal handler");
        return;
    }
    tracing::info!("shutting down");
}
