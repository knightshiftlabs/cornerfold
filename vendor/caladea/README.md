# Caladea

A font whose letters are exactly as wide as those of Cambria, by Huerta Tipográfica, made for Chrome OS. Word documents set in Cambria are drawn with it (`src/lib/typeNames.ts`).

The Caladea that npm and Google Fonts carry was redrawn later, and its letters have other widths, so lines would break elsewhere. These files are the first one (version 1.002), from Debian’s package `fonts-crosextra-caladea` 20130214-2.1:

| File there | SHA-256 |
| --- | --- |
| Caladea-Regular.ttf | `d2f6cad33f191e65b68bd74e6d4f7708080a41b32db635866109df3090265d91` |
| Caladea-Bold.ttf | `74eda4fc5ffba0d8dc4aa76d41499f5ab76168d9ed6141c6417064c6244db9b6` |
| Caladea-Italic.ttf | `9c968bf60ba1e851cdfea77c71e3540c57792f77482dd241acc29d1425569c4e` |
| Caladea-BoldItalic.ttf | `f47a35ad6cd0efa9914d93f9d03c93e30c55da43674bccfabac73b3c0d522c01` |

Changed: packed for the web, without instructions for small screens and tables nothing here reads. Made with fonttools:

```
for s in Regular Bold Italic BoldItalic; do
  pyftsubset Caladea-$s.ttf --unicodes='*' --flavor=woff --no-hinting --layout-features='' \
    --drop-tables+=GPOS,GSUB,GDEF,DSIG,kern,gasp,VDMX,hdmx,LTSH,PCLT --name-IDs='0,1,2,3,4,5,6,13,14' --output-file=caladea-all-$s.woff
done
```

Copyright 2012 Huerta Tipográfica. Licensed under the Apache License, Version 2.0, whose text is in `public/licenses.txt`.
