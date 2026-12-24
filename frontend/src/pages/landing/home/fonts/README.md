# Rupee-only font files

Each file here holds one glyph, the rupee sign (U+20B9), cut from the matching weight of Inter or
Manrope as shipped by `@fontsource/inter` and `@fontsource/manrope` (the `latin-ext` file of that
weight). `home.css` declares them as the families `Inter Rupee` and `Manrope Rupee` and says why.

## Licence

Both fonts are under the SIL Open Font License, Version 1.1, and so are these cut-down copies.
Neither copyright statement names a Reserved Font Name.

- Inter: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
- Manrope: Copyright 2019 The Manrope Project Authors (https://github.com/googlefonts/manrope)

The full licence text is in `node_modules/@fontsource/inter/LICENSE` and
`node_modules/@fontsource/manrope/LICENSE`, and at https://openfontlicense.org.

## Making them again

With fontTools and brotli installed (`pip install fonttools brotli`), for each family and weight:

```
pyftsubset node_modules/@fontsource/<family>/files/<family>-latin-ext-<weight>-normal.woff2 \
  --unicodes=U+20B9 --layout-features='*' --flavor=woff2 --no-hinting --desubroutinize \
  --output-file=src/pages/landing/home/fonts/<family>-rupee-<weight>.woff2
```

`homeFonts.test.ts` checks there is one file for every weight `src/fonts.ts` ships.
