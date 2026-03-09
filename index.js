const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");
const axios = require("axios");

const PORT = process.env.PORT || 7002;
const TMDB_KEY = process.env.TMDB_KEY || "1587e42b775d238f0cd0615731a9c004";
const TMDB_BASE = "https://api.themoviedb.org/3";

// Keywords TMDB para BL/Boys Love
const BL_KEYWORDS = "289844"; // boys' love (bl) — keyword oficial TMDB

// Regiões e seus códigos ISO
const REGIONS = {
  "bl-thailand":   { name: "🇹🇭 BL Tailandês",   lang: "th", country: "TH" },
  "bl-korea":      { name: "🇰🇷 BL Coreano",      lang: "ko", country: "KR" },
  "bl-japan":      { name: "🇯🇵 BL Japonês",      lang: "ja", country: "JP" },
  "bl-china":      { name: "🇨🇳 BL Chinês",       lang: "zh", country: "CN" },
  "bl-taiwan":     { name: "🇹🇼 BL Taiwanês",     lang: "zh", country: "TW" },
  "bl-philippines":{ name: "🇵🇭 BL Filipino",     lang: "tl", country: "PH" },
};

// Categorias por gênero TMDB (18=Drama, 35=Comédia, 10749=Romance, 9648=Mistério, 10765=Sci-Fi/Fantasy)
const GENRES = {
  "bl-romance":  { name: "💕 BL Romance",        genre: "10749" },
  "bl-drama":    { name: "🎭 BL Drama",           genre: "18"    },
  "bl-comedy":   { name: "😄 BL Comédia",         genre: "35"    },
  "bl-mystery":  { name: "🔍 BL Mistério",        genre: "9648"  },
  "bl-fantasy":  { name: "✨ BL Fantasia",         genre: "10765" },
};

// Catálogos especiais
const SPECIALS = {
  "bl-popular":  { name: "🔥 BL Populares",       sort: "popularity.desc" },
  "bl-toprated": { name: "⭐ BL Mais Votados",     sort: "vote_average.desc" },
  "bl-new":      { name: "🆕 BL Lançamentos",      sort: "first_air_date.desc" },
};

// Catálogos de filmes BL
const MOVIE_CATALOGS = [
  { id: "bl-movies-popular",  type: "movie", name: "🎬 BL Filmes Populares",    sort: "popularity.desc" },
  { id: "bl-movies-toprated", type: "movie", name: "⭐ BL Filmes Mais Votados",  sort: "vote_average.desc" },
  { id: "bl-movies-thailand", type: "movie", name: "🇹🇭 BL Filmes Tailandeses", lang: "th", country: "TH" },
  { id: "bl-movies-korea",    type: "movie", name: "🇰🇷 BL Filmes Coreanos",    lang: "ko", country: "KR" },
  { id: "bl-movies-japan",    type: "movie", name: "🇯🇵 BL Filmes Japoneses",   lang: "ja", country: "JP" },
  { id: "bl-movies-china",    type: "movie", name: "🇨🇳 BL Filmes Chineses",    lang: "zh", country: "CN" },
];

// Monta catálogos para o manifesto
const allCatalogs = [
  ...Object.entries(SPECIALS).map(([id, c]) => ({
    id, type: "series", name: c.name,
    extra: [{ name: "skip", isRequired: false }],
    extraSupported: ["skip"],
  })),
  ...Object.entries(REGIONS).map(([id, c]) => ({
    id, type: "series", name: c.name,
    extra: [{ name: "skip", isRequired: false }],
    extraSupported: ["skip"],
  })),
  ...Object.entries(GENRES).map(([id, c]) => ({
    id, type: "series", name: c.name,
    extra: [{ name: "skip", isRequired: false }],
    extraSupported: ["skip"],
  })),
  ...MOVIE_CATALOGS.map(c => ({
    id: c.id, type: "movie", name: c.name,
    extra: [{ name: "skip", isRequired: false }],
    extraSupported: ["skip"],
  })),
];

const manifest = {
  id: "br.blcatalog.stremio",
  version: "1.0.0",
  name: "BL Catalog",
  description: "Catálogo de Boys Love (BL) asiático organizado por região e gênero. Use junto com o addon PiFansubs para legendas em PT-BR.",
  logo: "https://image.tmdb.org/t/p/w200/ieePfhScQdToCEWzMuaskwYru0d.jpg",
  resources: ["catalog", "meta"],
  types: ["series", "movie"],
  catalogs: allCatalogs,
  idPrefixes: ["tt", "tmdb:"],
};

const builder = new addonBuilder(manifest);

// ─── Cache simples ─────────────────────────────────────────────────────────────
const cache = new Map();
function getCache(key) { return cache.get(key) ?? null; }
function setCache(key, value, ttlMs = 30 * 60 * 1000) {
  cache.set(key, value);
  setTimeout(() => cache.delete(key), ttlMs);
}

// ─── TMDB helpers ──────────────────────────────────────────────────────────────
function tmdbToMeta(show) {
  const imdbId = show.external_ids?.imdb_id;
  const id = imdbId || `tmdb:${show.id}`;
  return {
    id,
    type: "series",
    name: show.name || show.original_name,
    poster: show.poster_path ? `https://image.tmdb.org/t/p/w500${show.poster_path}` : null,
    background: show.backdrop_path ? `https://image.tmdb.org/t/p/w1280${show.backdrop_path}` : null,
    description: show.overview,
    releaseInfo: show.first_air_date?.slice(0, 4),
    imdbRating: show.vote_average ? show.vote_average.toFixed(1) : null,
  };
}

async function discoverBL({ sortBy = "popularity.desc", lang = null, country = null, genre = null, page = 1, mediaType = "tv" }) {
  // Filmes: exige AMBAS as keywords (AND) para ser mais restrito
  // Séries: só BL_KEYWORDS já funciona bem
  const keywords = mediaType === "movie" ? `${BL_KEYWORDS},240305` : BL_KEYWORDS;
  const params = new URLSearchParams({
    api_key: TMDB_KEY,
    with_keywords: keywords,
    without_genres: "16",  // exclui Animation
    sort_by: sortBy,
    page: String(page),
    "vote_count.gte": "3",
  });
  if (lang) params.set("with_original_language", lang);
  if (country) params.set("with_origin_country", country);
  if (genre) params.set("with_genres", genre);

  const endpoint = mediaType === "movie" ? "movie" : "tv";
  const { data } = await axios.get(`${TMDB_BASE}/discover/${endpoint}?${params}`, { timeout: 10000 });

  // Filtro extra: garante idioma correto (TMDB às vezes ignora o filtro)
  if (lang && data.results) {
    data.results = data.results.filter(s => s.original_language === lang);
  }

  // Filtro extra: para filmes, garante que tem release_date e não first_air_date
  if (mediaType === "movie" && data.results) {
    data.results.slice(0,3).forEach(s => {
      console.log(`[TMDB] id=${s.id} release_date=${s.release_date} first_air_date=${s.first_air_date} name=${s.name||s.title}`);
    });
    data.results = data.results.filter(s => s.release_date && !s.first_air_date);
  }

  return data;
}

async function getImdbIds(tmdbIds) {
  // Busca IMDB IDs em paralelo (máx 5 por vez para não sobrecarregar)
  const results = [];
  for (let i = 0; i < tmdbIds.length; i += 5) {
    const batch = tmdbIds.slice(i, i + 5);
    const resolved = await Promise.all(batch.map(async (id) => {
      const cacheKey = `ext:${id}`;
      const cached = getCache(cacheKey);
      if (cached) return cached;
      try {
        // busca external_ids — tenta tv e movie em paralelo
      let data;
      try {
        ({ data } = await axios.get(`${TMDB_BASE}/tv/${id}/external_ids?api_key=${TMDB_KEY}`, { timeout: 8000 }));
        if (!data?.imdb_id) {
          const r = await axios.get(`${TMDB_BASE}/movie/${id}/external_ids?api_key=${TMDB_KEY}`, { timeout: 8000 });
          data = r.data;
        }
      } catch {
        try {
          ({ data } = await axios.get(`${TMDB_BASE}/movie/${id}/external_ids?api_key=${TMDB_KEY}`, { timeout: 8000 }));
        } catch { data = {}; }
      }
        const imdb = data.imdb_id || null;
        setCache(cacheKey, imdb, 7 * 24 * 60 * 60 * 1000);
        return imdb;
      } catch { return null; }
    }));
    results.push(...resolved);
  }
  return results;
}

// ─── Catalog handler ──────────────────────────────────────────────────────────
builder.defineCatalogHandler(async ({ type, id, extra }) => {
  const skip = parseInt(extra?.skip) || 0;
  const page = Math.floor(skip / 20) + 1;
  console.log(`[CATALOG] type=${type} id=${id} page=${page}`);
  const cacheKey = `cat:${id}:${page}`;
  const cached = getCache(cacheKey);
  if (cached) { console.log(`[CATALOG] cache hit`); return cached; }

  try {
    let sortBy = "popularity.desc";
    let lang = null;
    let country = null;
    let genre = null;

    let mediaType = "tv";

    if (SPECIALS[id]) {
      sortBy = SPECIALS[id].sort;
    } else if (REGIONS[id]) {
      lang = REGIONS[id].lang;
      country = REGIONS[id].country || null;
    } else if (GENRES[id]) {
      genre = GENRES[id].genre;
      sortBy = "vote_count.desc";
    } else {
      // Catálogos de filmes
      const movieCat = MOVIE_CATALOGS.find(c => c.id === id);
      if (movieCat) {
        mediaType = "movie";
        sortBy = movieCat.sort || "popularity.desc";
        lang = movieCat.lang || null;
        country = movieCat.country || null;
      }
    }

    const tmdbData = await discoverBL({ sortBy, lang, country, genre, page, mediaType });
    const shows = tmdbData.results || [];

    // Busca IMDB IDs para usar como IDs do Stremio
    const tmdbIds = shows.map(s => s.id);
    const imdbIds = await getImdbIds(tmdbIds);

    const metas = shows.map((show, i) => {
      const imdbId = imdbIds[i];
      const isMovie = mediaType === "movie";
      // Ambos filmes e séries: usa tt quando disponível (Stremio reconhece corretamente)
      // tmdb: só como fallback quando não tem IMDB ID
      const itemId = imdbId || `tmdb:${show.id}`;
      return {
        id: itemId,
        type: isMovie ? "movie" : "series",
        name: show.name || show.original_name || show.title || show.original_title,
        poster: show.poster_path ? `https://image.tmdb.org/t/p/w500${show.poster_path}` : null,
        background: show.backdrop_path ? `https://image.tmdb.org/t/p/w1280${show.backdrop_path}` : null,
        description: show.overview,
        releaseInfo: isMovie ? show.release_date?.slice(0, 4) : show.first_air_date?.slice(0, 4),
      };
    }).filter(m => m.poster); // remove sem poster

    console.log(`[CATALOG] ${metas.length} ${mediaType === "movie" ? "filmes" : "séries"}`);
    const result = { metas, hasMore: tmdbData.total_pages > page };
    setCache(cacheKey, result, 60 * 60 * 1000); // 1h
    return result;
  } catch (e) {
    console.error(`[CATALOG] Erro: ${e.message}`);
    return { metas: [] };
  }
});

// ─── Meta handler (só para IDs tmdb: sem IMDB) ───────────────────────────────
// Resolve TMDB ID a partir de tt (IMDB) ou tmdb: prefixo
async function resolveTmdbId(id) {
  if (id.startsWith("tmdb:")) return id.replace("tmdb:", "");
  if (id.startsWith("tt")) {
    const cacheKey = `tmdbid:${id}`;
    const cached = getCache(cacheKey);
    if (cached) return cached;
    try {
      const { data } = await axios.get(`${TMDB_BASE}/find/${id}`, {
        params: { api_key: TMDB_KEY, external_source: "imdb_id" },
        timeout: 8000,
      });
      const r = (data.tv_results || [])[0] || (data.movie_results || [])[0];
      if (!r) return null;
      setCache(cacheKey, String(r.id), 7 * 24 * 60 * 60 * 1000);
      return String(r.id);
    } catch { return null; }
  }
  return null;
}

// Busca todos os episódios de todas as temporadas
async function fetchAllEpisodes(tmdbId, totalSeasons) {
  const videos = [];
  for (let s = 1; s <= totalSeasons; s++) {
    try {
      const { data } = await axios.get(`${TMDB_BASE}/tv/${tmdbId}/season/${s}`, {
        params: { api_key: TMDB_KEY, language: "pt-BR" },
        timeout: 8000,
      });
      for (const ep of (data.episodes || [])) {
        videos.push({
          id: `tt_s${s}e${ep.episode_number}`, // placeholder, Cinemeta usa tt:s:e
          season: s,
          episode: ep.episode_number,
          title: ep.name || `Episódio ${ep.episode_number}`,
          overview: ep.overview || "",
          thumbnail: ep.still_path
            ? `https://image.tmdb.org/t/p/w300${ep.still_path}`
            : null,
          released: ep.air_date ? new Date(ep.air_date).toISOString() : null,
        });
      }
    } catch (e) {
      console.warn(`[META] Erro temporada ${s}: ${e.message}`);
    }
  }
  return videos;
}

builder.defineMetaHandler(async ({ type, id }) => {
  console.log(`[META] type=${type} id=${id}`);

  const tmdbId = await resolveTmdbId(id);
  if (!tmdbId) {
    console.log(`[META] Não resolveu TMDB para ${id}`);
    return { meta: null };
  }

  const cacheKey = `meta:full:${tmdbId}`;
  const cached = getCache(cacheKey);
  if (cached) return { meta: cached };

  try {
    // Busca detalhes completos + elenco + conteúdo externo
    // Detecta se é filme ou série
    const isMovie = type === "movie";
    const endpoint = isMovie ? "movie" : "tv";

    const { data } = await axios.get(
      `${TMDB_BASE}/${endpoint}/${tmdbId}`,
      { params: { api_key: TMDB_KEY, language: "pt-BR", append_to_response: "credits,external_ids,content_ratings" }, timeout: 10000 }
    );

    console.log(`[META] ${data.name || data.title} — ${isMovie ? "filme" : `${data.number_of_seasons} temp`}`);

    // Episódios só para séries
    const realSeasons = isMovie ? 0 : (data.seasons || []).filter(s => s.season_number > 0).length;
    const videos = isMovie ? undefined : await fetchAllEpisodes(tmdbId, realSeasons);

    // Elenco principal (top 10)
    const cast = (data.credits?.cast || []).slice(0, 10).map(p => p.name);

    // Classificação indicativa
    const ratings = data.content_ratings?.results || [];
    const ptRating = ratings.find(r => r.iso_3166_1 === "BR") || ratings.find(r => r.iso_3166_1 === "US");

    // Duração do episódio
    const runtime = data.episode_run_time?.[0] || null;

    const meta = {
      id,
      type,
      name: data.name || data.title,
      poster: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      background: data.backdrop_path ? `https://image.tmdb.org/t/p/w1280${data.backdrop_path}` : null,
      description: data.overview,
      releaseInfo: data.first_air_date
        ? (data.status === "Ended"
          ? `${data.first_air_date.slice(0,4)}–${data.last_air_date?.slice(0,4) || ""}`
          : data.first_air_date.slice(0,4))
        : null,
      runtime: runtime ? `${runtime} min` : null,
      genres: data.genres?.map(g => g.name),
      cast,
      country: data.origin_country?.join(", ") || null,
      imdbRating: data.vote_average ? data.vote_average.toFixed(1) : null,
      videos: videos && videos.length > 0 ? videos : undefined,
    };

    setCache(cacheKey, meta, 6 * 60 * 60 * 1000); // 6h
    return { meta };
  } catch (e) {
    console.error(`[META] Erro: ${e.message}`);
    return { meta: null };
  }
});

serveHTTP(builder.getInterface(), { port: PORT });
console.log(`\n✅ BL Catalog addon rodando em http://localhost:${PORT}`);
console.log(`📺 Instale no Stremio: http://localhost:${PORT}/manifest.json\n`);
