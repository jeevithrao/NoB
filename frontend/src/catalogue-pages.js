// Stable server pagination. Reject a stalled/malformed page rather than silently
// dropping tours; bounded for the pilot's client-side filters.
export async function fetchCataloguePages(fetchPage, {pageSize=100,maxPages=50}={}) {
  const rows=[], seen=new Set()
  for(let page=0;page<maxPages;page++){
    const batch=await fetchPage({limit:pageSize,offset:page*pageSize})
    if(!Array.isArray(batch)||batch.length>pageSize)throw Error('Invalid catalogue page.')
    for(const item of batch){
      if(!item?.id||seen.has(item.id))throw Error('Catalogue changed while loading. Retry.')
      seen.add(item.id);rows.push(item)
    }
    if(batch.length<pageSize)return rows
  }
  throw Error('Catalogue exceeds the current browsing limit.')
}
