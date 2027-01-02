import { analyzeTracks } from './analyze-tracks';
import { downloadTrackSvgs } from './download-track-svgs';
import { generateSeriesMapping } from './generate-series-mapping';
import { generateCarClassMapping } from './generate-car-class-mapping';
import { generateTrackJson } from './generate-paths-json';
import { downloadAssetCatalogs } from './download-asset-catalogs';
import { login } from './login';

const main = async () => {
  const accessToken = await login();
  const downloaded = await downloadAssetCatalogs(accessToken);
  await downloadTrackSvgs(accessToken);
  await generateTrackJson();
  generateSeriesMapping();
  // A file left by an earlier run must not rewrite the bundled classes.
  if (downloaded.has('car-classes')) generateCarClassMapping();
  else
    console.warn(
      'Car class catalog not downloaded: left the bundled class mapping unchanged'
    );
  await analyzeTracks();
};

main();
