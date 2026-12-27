import { Resvg } from '@resvg/resvg-js'
import { readFileSync, writeFileSync } from 'node:fs'

const svg = readFileSync('public/icons/mark.svg', 'utf8')
for (const width of [180, 192, 512]) {
  const renderer = new Resvg(svg, { fitTo: { mode: 'width', value: width } })
  writeFileSync('public/icons/icon-' + width + '.png', renderer.render().asPng())
}
