import { Header, Link, SectionLabel } from '../components/ui';
import { useCloud } from '../cloud';

/** Vad Agir Home sparar, var och hur länge – i klartext. */
export function Integritet() {
  const c = useCloud();
  const rader: [string, string][] = [
    ['I telefonen', 'Scener, scheman, knappar, händelselogg, rumsfoton och inställningar sparas i den här telefonen. Inget av det lämnar telefonen om du inte loggar in.'],
    ['I Agir-molnet', c.household
      ? `Du är med i ${c.household.name}. Hushållets delade inställningar, rumsfoton, medlemmarnas namn och e-post, push-adresser och kamerahändelser sparas i Agir-molnet, på servrar i Stockholm. Bara medlemmar i hushållet kommer åt dem.`
      : 'Loggar du in sparas hushållets delade inställningar, rumsfoton, namn och e-post, push-adresser och kamerahändelser i Agir-molnet, på servrar i Stockholm. Bara medlemmar i hushållet kommer åt dem.'],
    ['Kameror', 'Livebilden går direkt mellan telefonerna och spelas inte in. Vid larm och ringningar sparas en stillbild och ett kort klipp i hushållets molnmapp. De raderas automatiskt efter 30 dagar.'],
    ['Röst', 'Röststyrningen använder telefonens eller webbläsarens taligenkänning. Hur den hanterar ljudet beror på telefonen – i Chrome skickas talet till Google för att bli text. Agir sparar bara texten i samtalet, i telefonen.'],
    ['Elpris och väder', 'Appen hämtar spotpris för ditt elområde (elprisetjustnu.se) och väder för din ort (Open-Meteo). Bara elområdet och ortens koordinater skickas, aldrig vem du är.'],
    ['Home Assistant', 'Adressen och nyckeln till Home Assistant sparas bara i den här telefonen och skickas bara till din egen Home Assistant.'],
    ['Radera', 'Lämna hushållet under Konto så tas du bort från det. Vill du att kontot och allt hushållets data raderas helt, mejla oss så gör vi det inom 30 dagar.'],
  ];
  return (
    <div className="skarm lista-skarm hem4">
      <Header title="Integritet" backTo="/installningar" backLabel="Inställningar" status="Vad som sparas, var och hur länge" />
      <div className="konto-block">
        {rader.map(([rubrik, text]) => (
          <div key={rubrik}>
            <SectionLabel>{rubrik}</SectionLabel>
            <p className="konto-text">{text}</p>
          </div>
        ))}
        <Link to="/konto" className="textknapp" style={{ alignSelf: 'flex-start' }}>Till Konto</Link>
      </div>
    </div>
  );
}
