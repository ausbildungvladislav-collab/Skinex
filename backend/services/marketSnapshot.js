const db=require('../database/db');

function saveMarketSnapshot(ts=Math.floor(Date.now()/3600000)*3600000){
 const marketCap=db.prepare('SELECT COALESCE(SUM(current_price*supply),0) value FROM assets WHERE hidden=0').get().value;
 const tradingVolume=db.prepare('SELECT COALESCE(SUM(price*quantity),0) value FROM trades').get().value;
 db.prepare('INSERT OR REPLACE INTO market_snapshots(ts,market_cap,trading_volume) VALUES(?,?,?)').run(ts,marketCap,tradingVolume);
}

module.exports={saveMarketSnapshot};
