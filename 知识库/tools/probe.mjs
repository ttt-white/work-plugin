import { settings } from '../src/core/paths.mjs';
import { openDB } from '../src/core/corpus.mjs';
import { LocalSearch,openStore,vectorReady } from '../src/core/qmd.mjs';
import { Retriever } from '../src/core/search.mjs';
const config=settings();
if(process.argv[2])config.embed=process.argv[2];
const db=openDB(config.dir);
const engine=vectorReady(db,config)?new LocalSearch(db,config,await openStore(db,config)):null;
const r=new Retriever(db,config,engine);
try {
  if(engine){console.time('warm');console.log(await engine.warm());console.timeEnd('warm');}
  for(const query of process.argv.slice(3)){
    const start=performance.now();
    const result=await r.run({query},{strict:true,cache:false});
    console.log(query,result.engine,Math.round(result.timing.first),Math.round(result.timing.recall),Math.round(performance.now()-start),'ms');
    console.log(result.hits.slice(0,6).map(h=>h.path+'#'+h.start+' '+h.score+' '+h.reason+' '+h.excerpt.slice(0,36)).join('\n'));
  }
} finally{await engine?.close();db.close();}
