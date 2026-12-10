# Colour grading

Sprites from different sources are graded to match her body photo
(`footage/src/img12.jpg`, daylight on grass), measured on her tan fur in Lab:

| Source | Before (L a b) | After | How |
| --- | --- | --- | --- |
| Body, img12 | 178 143 145 | reference | none |
| Sleep, vid06 22.8–24.9 s | 153 141 150 | 179 140 147 | Kdenlive: white balance 8200 K, brightness 1.25 × 1.03 |
| Paw, img22 | 160 138 145 | 193 140 141 | Lab mean/std transfer to her front legs in img12 |

`sleep.kdenlive-cli.json` is the Kdenlive connector project; `sleep.mlt` is its
export. Render it with:

```bash
./fix-mlt.sh sleep.mlt 8200
melt sleep.mlt -consumer avformat:sleep_graded.mp4 vcodec=libx264 crf=12 an=1
```

`fix-mlt.sh` works around three problems in the connector's export: it writes a
16:9 display aspect for portrait projects, it writes `avfilter.*` parameters
without the `av.` prefix MLT needs (so white balance and saturation were
silently ignored), and its `filter_set_param` fails on `colortemperature`.
