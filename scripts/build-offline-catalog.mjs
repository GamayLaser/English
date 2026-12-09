import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const read = async relative => JSON.parse(await readFile(path.join(publicDir, relative), 'utf8'));
const groups = [];
const seen = new Set();
function group(id, title, module, entries, mediaField = 'audioUrl') {
  const items = entries.filter(entry => typeof entry[mediaField] === 'string' && entry[mediaField]).map(entry => {
    const remoteUrl = entry[mediaField];
    if (seen.has(remoteUrl)) throw new Error(`Duplicate offline media: ${remoteUrl}`);
    seen.add(remoteUrl);
    const routeBase = module === 'courses' ? (id.startsWith('englishpod-') ? 'englishpod' : 'american-english') : module === 'novels' ? 'reading' : module;
    const queryKey = module === 'courses' ? 'lesson' : module === 'novels' ? 'chapter' : 'item';
    const progressKey = module === 'courses' ? `course:${entry.id}` : `${module === 'novels' ? 'novel' : module === 'podcasts' ? 'podcast' : 'show'}:${entry.id}`;
    return { id: `${id}:${entry.id}`, contentId: entry.id, route: `/${routeBase}?${queryKey}=${encodeURIComponent(entry.id)}`, progressKey,
      ...(entry.posterUrl ? { artworkUri: entry.posterUrl } : {}), title: entry.titleZh || entry.title, module, remoteUrl,
      ...(entry.size > 0 ? { size: entry.size } : {}), groupId: id, groupTitle: title };
  });
  if (items.length || module === 'novels') groups.push({ id, title, module, items });
}

// Read only public content. No media requests, environment values or private files.
const volumeFiles = (await readdir(path.join(publicDir, 'novel-data/volumes'))).filter(file => /^vol-\d+\.json$/.test(file)).sort();
for (const file of volumeFiles) {
  const volume = await read(`novel-data/volumes/${file}`);
  const chapters = await Promise.all(volume.chapters.map(async chapter => {
    const content = await read(`novel-data/chapters/${chapter.file}`);
    return { ...chapter, audioUrl: content.audioUrl };
  }));
  group(`novels-${volume.id}`, volume.name, 'novels', chapters);
}
const [daily, englishPodPodcasts, shows, americanEnglish, englishPod] = await Promise.all([
  read('podcast-data/index.json'), read('englishpod/podcasts.json'), read('shows/index.json'),
  read('american-english/index.json'), read('englishpod/index.json'),
]);
group('podcasts-daily', 'Daily English Talk', 'podcasts', daily.episodes);
group('podcasts-englishpod', 'EnglishPod 讲解', 'podcasts', englishPodPodcasts.episodes);
group('shows-series', '影视 · 剧集', 'shows', shows.videos.filter(video => /^[SL]\d+E\d+/i.test(video.id)), 'videoUrl');
group('shows-films', '影视 · 电影', 'shows', shows.videos.filter(video => !/^[SL]\d+E\d+/i.test(video.id)), 'videoUrl');
const categories = { starter: '入门', beginner: '初级', intermediate: '中级', advanced: '高级' };
for (const [id, label] of Object.entries(categories)) {
  group(`american-english-${id}`, `赖世雄 · ${label}`, 'courses', americanEnglish.lessons.filter(lesson => lesson.category === id));
  group(`englishpod-${id}`, `EnglishPod 对话 · ${label}`, 'courses', englishPod.lessons.filter(lesson => lesson.category === id));
}
await mkdir(path.join(publicDir, 'offline'), { recursive: true });
await writeFile(path.join(publicDir, 'offline/catalog.json'), `${JSON.stringify({ version: 1, groups })}\n`);
console.log(`Offline catalog: ${groups.length} groups, ${seen.size} media files (no media downloaded).`);
