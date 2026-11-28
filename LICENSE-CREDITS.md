# Créditos — sprites do escritório Autocenter

Este arquivo descreve a decisão de licença da entrega **Task 6** e o que entra em `public/`.

## Usado / aprovado

### MinZinn Pixel Vehicles

- **Licença:** [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- **Pacote:** [MinZinn Pixel Vehicles](https://minzinn.itch.io/pixel-art-vehicles) (itch.io)
- **Uso no wacrew:** sprites de carro lateral (`AC_CAR_SIDE*`) quando o operador coloca os PNGs em
  `assets-src/autocenter/minzinn/` e roda `npm run bake-autocenter-sprites`.
- **O que versionamos:** apenas o JSON cozido (`web/public/assets/autocenter-sprites-addon.json`), não
  os ZIPs/PNGs de terceiros.
- **Atribuição:** MinZinn — Pixel Vehicles (CC BY 4.0). Alterações: recorte, paleta e bake para o
  renderer do escritório.

### Props sem pack externo (fallback)

Quando não há packs locais, o bake gera placeholders próprios (`AC_TIRE_STACK`, `AC_TOOL_BENCH`,
`AC_LIFT_STATIC`) e reaproveita estética compatível com o bundle AIO já existente (sem Cyber City).

## Não usado (bloqueado nesta entrega)

### Cyber City Autoshop

- Pack **pago** (~US$ 6,99). **Não** baixamos, **não** incluímos e **não** referenciamos no bake.

### Garage Tycoon

- Só entraria se `assets-src/autocenter/garage-tycoon/LICENSE.txt` permitir **redistribuição** clara de
  PNGs no repositório / `public/`.
- O script `scripts/bake-autocenter-sprites.cjs` lê o `LICENSE.txt` inteiro; termos ambíguos ou que
  proíbem redistribuição → **não** copia sprites para `public/`.
- **Estado desta entrega:** sem `LICENSE.txt` verificado no tree; props de oficina usam bundle AIO +
  placeholders `AC_*`.

## Operação

```bash
# Opcional: coloque fontes em assets-src/autocenter/ (gitignored)
npm run bake-autocenter-sprites
node scripts/gerar-escritorio-autocenter.cjs
```

O tema Autocenter carrega `office-sprites-bundle.json` + merge de `autocenter-sprites-addon.json`
(cliente). Tipos ausentes no addon continuam com móveis AIO do layout — não quebra o canvas.