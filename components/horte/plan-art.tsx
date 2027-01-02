import type { PlanSector } from '@/lib/weekly-plans';

// The landscape is shared so the six illustrations read as one estate.
function Landscape() {
  return <>
    <circle cx="89" cy="33" r="19" fill="currentColor" opacity=".1"/>
    <path fill="currentColor" opacity=".09" d="M0 70 43 49 57 51 79 38 110 51 153 28 200 53V96H0Z"/>
    <path fill="currentColor" opacity=".12" d="M0 78Q47 43 109 61Q167 69 200 38V96H0Z"/>
    <path fill="currentColor" opacity=".12" d="M0 66Q60 81 104 66T200 62V96H0Z"/>
    <g fill="none" stroke="currentColor" opacity=".36">
      {[0,1,2,3,4,5,6].map(n=><path key={n} d={`M${n*30-60} 100Q${n*17+10} ${65+n*2} 202 ${61+n*5}`}/>)}
    </g>
  </>;
}

function TeaShoot() {
  return <>
    <path d="M98 101Q122 72 129 39M121 65 154 39M114 79 88 56" fill="none" strokeWidth="2.4"/>
    <path d="M125 54Q101 33 140 6Q150 38 125 54Z"/>
    <path d="M125 54Q128 33 140 6M127 44 117 34M130 33 122 24M128 40 141 26"/>
    <path d="M108 74Q74 78 63 37Q101 36 108 74Z"/>
    <path d="M63 37Q94 56 108 74M83 51 81 40M95 61 93 48M88 55 72 56M100 66 84 67"/>
    <path d="M124 63Q134 25 185 24Q171 68 124 63Z"/>
    <path d="M124 63Q148 44 185 24M139 52 144 38M153 43 160 29M143 50 164 51M157 41 175 41"/>
    <path d="M111 88Q136 60 177 78Q147 104 111 88ZM111 88 177 78M130 85 143 75M139 84 155 90"/>
  </>;
}

function TeaFields() {
  return <>
    <path d="M128 66Q131 39 111 30M132 65Q126 40 155 27M130 43 129 21M130 51 94 31M131 50 171 33"
      fill="none" strokeWidth="2.5"/>
    <path fill="currentColor" stroke="none" d="M85 33Q78 26 95 24Q99 16 115 17Q125 6 141 15Q157 12 161 21Q181 23 177 31Q174 38 154 34Q147 40 139 34Q133 31 126 34Q112 39 102 33Q91 37 85 33Z"/>
    <path d="M53 80Q122 42 203 64V99H48Z"/>
    <path d="M53 81Q132 52 195 69M53 88Q130 57 196 76M46 99Q120 65 194 86M84 99Q149 74 195 96"
      fill="none" strokeWidth="3.5"/>
    <path d="M5 94Q67 59 144 99H5Z"/>
    <path d="M37 99Q88 76 133 97M69 99Q100 88 120 97" fill="none" strokeWidth="3"/>
  </>;
}

function CoffeeBranch() {
  return <>
    <path d="M95 98Q118 49 155 13" strokeWidth="2.5" fill="none"/>
    <path d="M135 36Q96 41 85 7Q117 2 135 36ZM135 36 85 7M113 24 99 26M122 29 117 15"/>
    <path d="M131 46Q136 14 186 20Q161 53 131 46ZM131 46 186 20M150 37 154 24M158 33 172 33"/>
    <path d="M107 76Q87 47 47 61Q75 90 107 76ZM107 76 47 61M85 71 71 77M76 68 66 59"/>
    <path d="M108 76Q150 50 184 80Q145 99 108 76ZM108 76 184 80M151 78 140 68M139 78 151 88"/>
    {[[113,42],[104,53],[117,56],[126,47],[135,57],[146,53],[146,65],[156,61]].map(([x,y])=>
      <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
        <ellipse rx="7" ry="8" fill="#c47452"/><path d="M-3 -3 -1 -5" stroke="#ffe8d9"/>
      </g>)}
  </>;
}

function Avocado() {
  return <>
    <path d="M118 39Q136 19 129 9M130 22Q142 4 183 19Q157 39 130 22ZM130 22 183 19M131 16Q95 31 82 11Q110 0 131 16ZM131 16 82 11"/>
    <path d="M124 40C110 21 95 27 91 44S65 72 88 88Q105 99 129 76Z" fill="currentColor"/>
    <path d="M130 34C146 16 154 43 165 58C187 94 120 108 116 71C114 56 124 42 130 34Z" fill="#b9ce7b"/>
    <path d="M134 37C146 22 151 48 161 60C178 88 122 98 121 70C120 56 128 45 134 37Z" fill="#fff6c6" stroke="none"/>
    <circle cx="143" cy="69" r="14" fill="#995c36" stroke="#744523"/>
    <path d="M134 66Q136 60 142 60" stroke="#dfae78" strokeWidth="2.5" fill="none"/>
  </>;
}

function Cow() {
  return <>
    <path d="M93 100Q99 78 113 66H152Q166 80 171 100" />
    <path d="M108 38Q93 21 70 29Q82 50 107 48M153 38Q172 21 192 29Q182 50 156 48"/>
    <path d="M80 33Q94 33 106 44M182 33Q165 35 157 44" fill="none"/>
    <path d="M119 23Q100 24 98 9Q91 29 111 34M144 23Q162 24 165 9Q171 29 151 34"/>
    <path d="M106 32C107 15 153 15 156 32L153 56 145 77Q132 89 117 77L109 56Z"/>
    <path fill="currentColor" d="M107 34Q108 22 123 21Q126 35 117 39L110 45ZM154 29Q147 20 139 21Q130 24 138 39Q145 46 139 54Q144 61 151 56Z"/>
    <path d="M113 47Q118 42 122 49M141 48Q145 42 150 46"/>
    <circle cx="118" cy="48" r="2.5" fill="currentColor"/><circle cx="145" cy="48" r="2.5" fill="currentColor"/>
    <path d="M113 74Q114 62 124 64L139 64Q152 62 150 75Q147 87 131 86Q114 87 113 74Z" fill="#eacdb5"/>
    <path d="M121 71 124 74M142 71 139 74M125 81Q132 83 139 81" fill="none" strokeWidth="2.4"/>
  </>;
}

function Hen() {
  return <>
    <path d="M110 35Q97 34 99 26Q90 19 100 17Q99 6 108 14Q115 3 119 15Q131 7 127 23L121 31Z" fill="#c75a38"/>
    <path d="M101 36Q92 55 106 52L115 37M103 29 84 38 103 40Z" fill="#e79a41"/>
    <path d="M102 36C94 23 120 14 127 32Q140 56 158 49Q161 23 187 25L177 37Q191 33 191 40L176 50L185 53Q164 68 158 79Q145 96 111 87Q75 78 102 36Z"/>
    <path d="M105 44 107 55 115 48 117 55 125 46 129 50 131 40" fill="none"/>
    <path d="M113 67Q115 48 144 57L165 57Q134 89 113 67Z" fill="#e7b367"/>
    <path d="M126 64Q140 66 151 60M132 71Q145 70 152 64M112 87 109 97M138 89 141 98" fill="none"/>
    <circle cx="111" cy="31" r="2.3" fill="currentColor"/>
  </>;
}

const illustrations={tea_pluckers:TeaShoot,tea_casuals:TeaFields,coffee:CoffeeBranch,hass:Avocado,cattle:Cow,poultry:Hen};

export function PlanArt({sector}:{sector:PlanSector}) {
  const Illustration=illustrations[sector];
  return <svg className="plan-art" viewBox="0 0 200 96" aria-hidden="true">
    <Landscape/>
    <g fill="var(--illustration)" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      <Illustration/>
    </g>
  </svg>;
}
