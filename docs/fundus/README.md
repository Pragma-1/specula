# Specula chapter for Fundus

The user documentation as a Fundus chapter: `specula/` holds the pages, `_media/` the screenshots.

**Import:** in Fundus, **Settings → Import** (administrators), choose `specula-docs.zip` from the release or build it yourself:

```bash
cd docs/fundus && zip -r ../../specula-docs.zip specula _media
```

The preview lists one chapter (_Specula_) with ten pages and eleven images. Pages are linked with `[[slug|text]]`, so they keep working wherever the chapter sits in the wiki.
