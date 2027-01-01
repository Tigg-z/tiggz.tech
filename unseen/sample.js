/* Sample people and titles, used until live MDBList lookup is connected.
   The people, their history and the scores are made up. */
(function () {
  'use strict';
  // key | type | title | year | runtime in minutes (one episode for a show; ten are counted) | genres | sample score
  const rows = `
m1|movie|Interstellar|2014|169|Sci-Fi,Drama,Adventure|87
m2|movie|Inception|2010|148|Sci-Fi,Action,Thriller|88
m3|movie|The Matrix|1999|136|Sci-Fi,Action|87
m4|movie|Arrival|2016|116|Sci-Fi,Drama|80
m5|movie|Edge of Tomorrow|2014|113|Sci-Fi,Action|79
m6|movie|Blade Runner 2049|2017|164|Sci-Fi,Drama|80
m7|movie|Mad Max: Fury Road|2015|120|Action,Adventure|83
m8|movie|Ford v Ferrari|2019|152|Drama,Action|81
m9|movie|Rush|2013|123|Drama,Action|80
m10|movie|Baby Driver|2017|113|Action,Crime|75
m11|movie|Spirited Away|2001|125|Animation,Fantasy,Adventure|86
m12|movie|Your Name.|2016|106|Animation,Romance,Drama|84
m13|movie|Akira|1988|124|Animation,Sci-Fi,Action|80
m14|movie|Princess Mononoke|1997|134|Animation,Fantasy,Adventure|84
m15|movie|Knives Out|2019|130|Comedy,Crime,Mystery|79
m16|movie|The Grand Budapest Hotel|2014|99|Comedy,Drama|81
m17|movie|Hot Fuzz|2007|121|Comedy,Action,Mystery|78
m18|movie|Shaun of the Dead|2004|99|Comedy,Horror|79
m19|movie|Get Out|2017|104|Horror,Mystery,Thriller|77
m20|movie|A Quiet Place|2018|90|Horror,Sci-Fi,Thriller|75
m21|movie|The Thing|1982|109|Horror,Sci-Fi,Mystery|82
m22|movie|Parasite|2019|132|Drama,Thriller,Comedy|85
m23|movie|Whiplash|2014|106|Drama,Music|85
m24|movie|La La Land|2016|128|Romance,Drama,Music|80
m25|movie|Se7en|1995|127|Crime,Mystery,Thriller|86
m26|movie|Heat|1995|170|Crime,Action,Drama|83
m27|movie|The Princess Bride|1987|98|Fantasy,Romance,Adventure|80
m28|movie|District 9|2009|112|Sci-Fi,Action,Thriller|79
s1|show|Severance|2022|50|Sci-Fi,Mystery,Drama|87
s2|show|The Expanse|2015|45|Sci-Fi,Drama|85
s3|show|Cowboy Bebop|1998|24|Animation,Sci-Fi,Action|89
s4|show|Fullmetal Alchemist: Brotherhood|2009|24|Animation,Fantasy,Adventure|91
s5|show|Breaking Bad|2008|47|Crime,Drama,Thriller|95
s6|show|Dark|2017|53|Sci-Fi,Mystery,Drama|87
s7|show|Brooklyn Nine-Nine|2013|22|Comedy,Crime|84
s8|show|The Office|2005|22|Comedy|90
s9|show|Arcane|2021|41|Animation,Action,Fantasy|90
s10|show|Chernobyl|2019|65|Drama,Thriller|93`;
  const titles = rows.trim().split('\n').map((r) => {
    const [key, type, title, year, runtime, genres, score] = r.split('|');
    return { key, type, title, year: +year, runtime: +runtime * (type === 'show' ? 10 : 1), genres: genres.toLowerCase().split(','), score: +score };
  });
  const person = (name, history, seen, part, favorites, watchlist) => {
    const p = { name, rewatch: false, history, seen: {}, favorites: favorites.split(' ').filter(Boolean), watchlist: watchlist.split(' ').filter(Boolean), genres: {} };
    for (const k of seen.split(' ').filter(Boolean)) p.seen[k] = 'seen';
    for (const k of part.split(' ').filter(Boolean)) p.seen[k] = 'part';
    for (const t of titles) if (p.seen[t.key]) for (const g of t.genres) p.genres[g] = (p.genres[g] || 0) + 1;
    return p;
  };
  self.Sample = {
    titles,
    people: [
      person('maya_sample', 'full', 'm1 m2 m3 m5 m8 m10 m13 m28 s3 s5', 's2', 'm3 m8 s3', 'm6 m9 m11 m21 m22 m4 s1 s9'),
      person('leo_sample', 'full', 'm2 m3 m7 m15 m17 m23 m11 m25 s8 s7', 's1', 'm3 m17 s8', 'm6 m4 m13 m14 m26 m19 m9 s9 s6'),
      person('zanele_sample', 'full', 'm12 m16 m18 m19 m24 m27 m22 s4', 's9', 'm12 m27', 'm11 m6 m16 m20 m4 s1 s10'),
      person('private_sample', 'none', '', '', '', ''),
    ],
  };
})();
