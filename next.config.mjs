export default {
  output:"standalone",devIndicators:false,
  async rewrites(){return [{source:"/api/:path*",destination:(process.env.ROUTE_API_URL ?? "http://127.0.0.1:44381")+"/api/:path*"}];}
};
