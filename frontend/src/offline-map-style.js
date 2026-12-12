const lngLat=([lat,lng])=>[lng,lat]
const collection=features=>({type:'FeatureCollection',features})

export function offlineStyle(manifest,tileUrl,geometry){
  const recorded=geometry.source==='recorded'
  const features=geometry.line.length>1?[{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:geometry.line.map(lngLat)}}]:[]
  const roadWidth=['interpolate',['linear'],['zoom'],11,.5,15,1.8,19,5]
  const casingWidth=['interpolate',['linear'],['zoom'],11,2.3,15,3.6,19,6.8]
  const layer=(id,type,sourceLayer,paint,filter)=>({id,type,source:'city','source-layer':sourceLayer,paint,...(filter?{filter}:{})})
  const polygons=['==',['geometry-type'],'Polygon']
  const lines=['==',['geometry-type'],'LineString']
  return {version:8,sources:{
    city:{type:'vector',tiles:[tileUrl],bounds:manifest.bounds,minzoom:manifest.minZoom,maxzoom:manifest.maxZoom},
    walk:{type:'geojson',data:collection(features)},
  },layers:[
    {id:'paper',type:'background',paint:{'background-color':'#F0E8DB'}},
    layer('earth','fill','earth',{'fill-color':'#F0E8DB'},polygons),
    layer('landuse','fill','landuse',{'fill-color':['match',['get','kind'],'park','#D4DCC3','forest','#D0D9C1','grass','#DEE1CB','#E8DECD'],'fill-opacity':.75},polygons),
    layer('water','fill','water',{'fill-color':'#BACFD0'},polygons),
    layer('buildings','fill','buildings',{'fill-color':'#CDBDA6','fill-outline-color':'#B5A38C','fill-opacity':.82},polygons),
    layer('road-casing','line','roads',{'line-color':'#C8B89F','line-width':casingWidth},lines),
    layer('roads','line','roads',{'line-color':'#FAF7F1','line-width':roadWidth},lines),
    {id:'walk-casing',type:'line',source:'walk',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#2E2520','line-width':8,...(recorded?{}:{'line-dasharray':[1,1.6]})}},
    {id:'walk-line',type:'line',source:'walk',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#E8845F','line-width':4,...(recorded?{}:{'line-dasharray':[1,1.6]})}},
  ]}
}

