import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import tailwind from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig.js';
import autoprefixer from 'autoprefixer';

export const workbenchRoot=fileURLToPath(new URL('..',import.meta.url));
export const projectRoot=fs.realpathSync(process.env.UI_EXPLORER_PROJECT_ROOT||workbenchRoot);
export const localRoot=path.join(workbenchRoot,'.local/ui-explorer');
const settings=path.join(projectRoot,'tailwind.config.ts');
const appTailwind=fs.existsSync(settings)?loadConfig(settings):{};

export function isolationPlugin(){return {
 name:'xareable-explorer-isolation',enforce:'pre',
 resolveId(id,importer){
  const target=id.startsWith('.')&&importer?path.resolve(path.dirname(importer),id):id;
  if(target.replaceAll('\\','/').startsWith(projectRoot.replaceAll('\\','/')+'/server/'))throw Error('Server modules are unavailable in UI Explorer.');
 },
};}
export function viteConfig(plugins=[]){return {
 root:workbenchRoot,configFile:false,envDir:false,envPrefix:'UI_EXPLORER_PUBLIC_UNUSED_',
 cacheDir:path.join(localRoot,'vite-cache'),publicDir:path.join(projectRoot,'client/public'),
 plugins:[isolationPlugin(),...plugins],
 resolve:{alias:{'@':path.join(projectRoot,'client/src'),'@shared':path.join(projectRoot,'shared')},dedupe:['react','react-dom','@tanstack/react-query']},
 esbuild:{jsx:'automatic'},
 css:{postcss:{plugins:[tailwind({...appTailwind,content:[path.join(projectRoot,'client/src/**/*.{ts,tsx}'),path.join(workbenchRoot,'ui-explorer/**/*.{ts,tsx}')]}),autoprefixer()]}},
 optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','@tanstack/react-query','wouter']},
 define:{'process.env.NODE_ENV':'"development"'},
};}
