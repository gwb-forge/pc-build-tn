const E=require('../engine.js'); const D=require('../data/products.json'); const P=D.products;
function show(label,r){ if(!r){console.log(label,'NO BUILD');return;}
 console.log(`\n${label} total=${r.total}DT score=${r.score}`);
 for(const c of E.CATEGORIES){const p=r.build[c]; console.log(`  ${c}: ${p?p.name+' — '+p.price+'DT @ '+p.store+' stock='+p.inStock:'integrated graphics'}`);} }
for(const b of [1500,2500,4000]) show(`gaming ${b}`,E.bestBuild(P,b,'gaming'));
for(const b of [1500]) show(`office ${b}`,E.bestBuild(P,b,'office'));
for(const u of ['gaming','editing','coding','office']) show(`${u} 3000`,E.bestBuild(P,3000,u));
const cpu=P.find(p=>p.modelKey==='ryzen5-5600'), mb=P.find(p=>p.category==='motherboard'&&p.socket==='AM5'), ram=P.find(p=>p.category==='ram'&&p.ramType==='DDR4'&&p.inStock!==false);
console.log('\nIncompatible AM4 CPU + AM5/DDR5 board + DDR4 RAM:');
E.checkCompatibility({cpu,motherboard:mb,ram}).forEach(i=>console.log(' ',i.level,i.message));
