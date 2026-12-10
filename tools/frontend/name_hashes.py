# Read-only helper: try to name archive entry hashes as fnv1a64 of upper-case asset paths.
# usage: python -I name_hashes.py <hashes file or comma list> [names...]
import sys, os, itertools
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import fnv1a64

arg = sys.argv[1]
want = set(open(arg).read().split()) if os.path.exists(arg) else set(arg.split(','))
NAMES = sys.argv[2:] or '''teamlogos conflogos rivalrylogos bowllogos lobbycategory espnbackgrounds trophylogos recruitingimages icons
loadingimages loadingscreens loading loadscreens mascots stadiumselect playerheads ingamemanual advertisers buttonicons backgrounds
menubackgrounds modeselect gamemodes frontend mainmenu tiles hubtiles tips loadingtips coachheads coaches stadiums stadiumimages
heisman awards trophies uniforms uniformicons playbooks plays formations playart teambanners banners helmets helmetlogos
conferencelogos news newsimages storyimages sponsors brands espn espnlogos legends legendimages dynasty roadtoglory rtg
ultimateteam ut teambuilder schedules weather backgroundimages screens splash splashscreens attract heismanimages campuslegend
positions positionicons recruitingregions states maps statemaps cities pipelines teambackgrounds stadiumbackgrounds
teamselect teamphotos stadiumphotos coachportraits players playerphotos hubs hubimages carousel carouselimages mode modes
loadingart loadingbackgrounds pressstart title titlescreen legal fonts gameflow gamemodeimages modeimages mainmenuimages
tilesimages menuimages menutiles dynastyimages rtgimages utimages heismanpics achievements trophyimages postseason bowls
weathericons stadiumthumbs stadiumlogos fieldlogos endzones teamcolors coachimages teamimages schoolimages'''.split()
BASES = ['ION\\NCAA\\ART\\COMMON\\SWAPPABLES\\', 'ION\\NCAA\\ART\\PS3\\SWAPPABLES\\', 'ION\\NCAA\\ART\\COMMON\\', 'ION\\NCAA\\ART\\',
         'ION\\NCAA\\ART\\COMMON\\FRONTEND\\', 'ION\\NCAA\\ART\\COMMON\\SWAPPABLES\\FRONTEND\\', 'ION\\NCAA\\ART\\COMMON\\LOADING\\']
found = 0
for n in NAMES:
    for b in BASES:
        for ext in ['', '.BIG', '.APT']:
            s = (b + n + ext).upper(); h = '%016x' % fnv1a64(s)
            if h in want: print(h, s); found += 1
print('found', found, 'of', len(want))
