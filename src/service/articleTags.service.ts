import type { TagService } from './tag/tag.service.js';

export async function resolveArticleTags(tags: Iterable<unknown>, tagService: Pick<TagService, 'getOrCreateTagId'>) {
  const resolved = [];
  for (const name of tags) {
    const id = await tagService.getOrCreateTagId(name);
    resolved.push({ name, id });
  }
  return resolved;
}
