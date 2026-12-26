# MiFU ⚽️

Web app personal con los partidos de **LaLiga**, **Champions League**, **Copa del Rey** y **Supercopa de España**: horario de España, **canal de TV** donde se emite y estado **en directo sin spoilers**.

- **Próximos**: portada con tus partidos y los más cercanos, y lista continua por días (con tira de días y calendario mensual). Cada partido lleva los colores de la camiseta de los dos equipos (`assets/colores.js`).
- **Jornadas**: J1…J38 de LaLiga (calendario oficial), jornadas de la fase liga de Champions y rondas de Copa (ida/vuelta).
- **En directo**: muestra el minuto (`67'`), `HT` en el descanso y `FINAL` al acabar. El marcador está **oculto por defecto**.
- **Resultados**: botón para destapar todos los marcadores (tecla `R`), o toca `? – ?` en un partido para ver solo ese.
- **Mis equipos**: Deportivo de La Coruña y FC Barcelona (en ese orden) aparecen destacados ★, arriba tienes su próximo partido y hay un filtro solo con sus partidos. Se cambian en `FAV` dentro de `assets/app.js`.
- **Tabla**: clasificación de LaLiga y Champions y tabla de jugadores (con zonas y últimos 5 partidos). Oculta por defecto, porque delata resultados: se abre con «Ver clasificación» o con el botón Resultados.
- **Ficha del partido**: canales con número de dial (Movistar / Orange), estadio y ronda.
- Instalable en el móvil (Compartir → Añadir a pantalla de inicio).
- **Sin conexión**: abre al instante con los últimos datos guardados (aviso «Sin conexión» en el pie).
- **Número en el icono** (iPhone con la app instalada): partidos de tus equipos que quedan hoy. Se activa desde el pie de la página.
- **Grabaciones** (botón de la cámara, con Plex conectado): todos los partidos grabados con su estado, si ya los viste, botón para verlos en Plex o borrarlos, y borrado automático de los ya vistos (al día siguiente, a los 3 días o a la semana).
- **Grabación en Plex** en la ficha de los partidos jugados: si se grabó, desde qué hora hasta cuál, si cubre el partido y la revisión del archivo (cortes, bucles, audio) que hace el revisor del Mac.

## Cómo funciona

| Qué | De dónde | Cuándo |
| --- | --- | --- |
| Calendario, estado y marcador | API pública de ESPN | Cada 15 min (GitHub Actions) + cada 30 s en el navegador mientras hay partidos en juego |
| Número de jornada de LaLiga | [openfootball](https://github.com/openfootball/football.json) | Cada 15 min |
| Canales de TV en España | futbolenlatv.es | Cada 15 min (se guardan los ya conocidos) |

`scripts/build-data.mjs` genera `data/matches.json`; la web (`index.html` + `assets/`) es estática, sin dependencias ni compilación.

## Publicar en GitHub Pages

1. Crea un repositorio vacío en GitHub (por ejemplo `mifut`).
2. Sube el código:
   ```bash
   git remote add origin https://github.com/TU_USUARIO/mifut.git
   git push -u origin main
   ```
3. En el repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Ve a **Actions → "Actualizar datos y publicar" → Run workflow** (la primera vez). Tu web quedará en `https://TU_USUARIO.github.io/mifut/`.

## Probar en local

```bash
node scripts/build-data.mjs
python3 -m http.server 4173
```

Abre <http://localhost:4173>. Parámetros de prueba: `?nolive` desactiva el refresco en directo y `?src=ruta.json` carga otro fichero de datos.

## Logos de canales

Los logos de `assets/channels/` vienen de Wikimedia Commons y son marcas de sus propietarios (Movistar Plus+, DAZN, Orange, RTVE). Se usan solo para identificar dónde se emite cada partido.
