# Mina uppgifter

Mina uppgifter är din egen lista i en organisation: uppgifterna där du är ansvarig, ordnade i dina egna grupper och precis i den ordning du väljer. Ingenting sorteras om åt dig.

![Mina uppgifter: grupper, deluppgifter, taggar och datum](../../screenshots/my-tasks.desktop.light.png)

## Grupper

Grupperna är personliga. Två personer i samma organisation har var sina grupper och var sin ordning.

- **Skapa en grupp vid markören:** tryck på **Tab+N** (håll ned Tab och tryck på N). Den nya gruppen börjar direkt under den markerade uppgiften, och uppgifterna nedanför flyttas med till den nya gruppen.
- **Gör om en uppgift till en grupp:** skriv ett namn som slutar med kolon, till exempel `Väntar på:`, och tryck på Enter. En etikett ber dig trycka på Enter en gång till för att göra raden till en grupprubrik.
- **Lägg till en grupp sist:** välj **Lägg till grupp** längst ned i listan.
- **Byt namn:** klicka på gruppens namn, eller markera rubriken och tryck på F2.
- **Fäll ihop eller ut:** klicka på pilen, eller markera rubriken och tryck på ← eller →. Alt-klick fäller ihop eller ut alla grupper.
- **Ändra ordning:** dra i rubriken, eller markera den och tryck på Ctrl+↑/Ctrl+↓.
- **Ta bort:** öppna rubrikens **⋯**-meny och välj **Ta bort grupp**. En tom grupp försvinner direkt (och kan ångras). Har gruppen uppgifter väljer du att flytta dem till en annan grupp eller **Ta bort uppgifterna också**. Du har alltid minst en grupp kvar.

### Inkorgen

**Inkorgen** är en särskild grupp som ligger fast högst upp. Hit kommer uppgifter som saknar grupp: uppgifter som någon annan har tilldelat dig och uppgifter som har lagts till från kommandoraden eller av en AI-agent. Den syns inte när den är tom. Dra uppgifterna vidare till dina egna grupper för att sortera dem. Inkorgen kan inte döpas om, flyttas eller tas bort.

### Återkommande

**↻ Återkommande** är en hopfälld del längst ner i listan. Där ligger återkommande uppgifter vars dag ligger mer än en vecka bort (hur länge ändrar du under Inställningar → Beteende), så att en månadsuppgift inte står i din grupp *Idag* hela månaden. En vecka före sin dag flyttar uppgiften tillbaka till sin egen grupp. Se [Delen Återkommande](./dates-and-repeats.md#delen-återkommande).

## Lägga till och redigera uppgifter

- **Enter** medan du redigerar lägger till en uppgift nedanför, **Skift+Enter** en ovanför. När en rad bara är markerad gör **N** och **Skift+N** samma sak, och **Q** (eller Tab+Q) lägger till en uppgift högst upp i den första gruppen.
- **Lägg till uppgift** sist i varje grupp lägger till en där.
- **Gå direkt vidare till beskrivningen:** tryck på **Alt+Enter** (⌥+Enter på en Mac) eller **Tab+R** i stället för Enter. Uppgiften skapas och öppnas i detaljpanelen med markören i beskrivningen. En ny rad påminner om det med **Alt+Enter Lägg till beskrivning** när du har skrivit namnet.
- **Ge en ny uppgift ett datum** medan du skriver namnet: klicka på kalendern till höger på raden, eller tryck på **Tab+D**. På en telefon trycker du på kalendern eller på knappen **Datum** ovanför tangentbordet. Välj ett datum, skriv vidare och tryck på Enter. Du kan också skriva datumet i namnet, till exempel `fre` ([Datum och upprepningar](./dates-and-repeats.md)).
- Klicka på ett namn för att redigera det. Ändringen sparas när du trycker på Enter eller Esc, går till en annan rad eller klickar någon annanstans.
- **Klistra in flera rader** i ett tomt namn, så erbjuder en etikett att skapa en uppgift per rad. Tryck på Enter för att godkänna, eller Esc för att klistra in texten som en enda rad.
- **Backsteg i ett tomt namn** tar bort raden, så länge uppgiften saknar beskrivning, deluppgifter, kommentarer och bilagor. Annars använder du Tab+Delete.

Medan du skriver ett namn kan du lägga till:

| Skriv | Det gör |
|---|---|
| ett datum, som `fre` eller `12 okt` | sätter förfallodatum ([Datum och återkommande uppgifter](./dates-and-repeats.md)) |
| `varje måndag` | gör uppgiften återkommande |
| `#tagg` | lägger till en tagg; förslag visas, och ett nytt namn skapar taggen |
| `@namn` | tilldelar uppgiften (delade organisationer) |
| `!1h` | lägger till en påminnelse ([Påminnelser](./reminders.md)) |

Det som känns igen markeras. Klicka på markeringen, eller tryck på backsteg direkt efter den, för att behålla den som vanlig text. Omge text med bakåtfnuttar (`` `nästa vecka` ``) så tolkas den inte alls.

## Deluppgifter

Deluppgifter är riktiga uppgifter med egna datum, taggar, beskrivning och deluppgifter, upp till fem nivåer djupt.

- **Tab+S** (eller **S** när raden är markerad) lägger till en deluppgift till den markerade uppgiften och låter dig skriva direkt. Enter i en deluppgift lägger till nästa.
- Pilen framför en överordnad uppgift visar eller döljer deluppgifterna i listan; ← och → gör samma sak från tangentbordet. rooster kommer ihåg vad du har fällt ut.
- Raden visar hur många som är klara, till exempel *2/5*.
- För att göra befintliga uppgifter till deluppgifter markerar du dem, öppnar kommandopaletten (Ctrl+K) och väljer **Gör till deluppgift av…**.
- En deluppgift där du är ansvarig men inte för den överordnade uppgiften visas som en egen rad, med den överordnade uppgiftens namn framför (*Överordnad ›*).

## Detaljpanelen

Panelen visar en uppgift i sin helhet: ansvarig, förfallodatum, upprepning, påminnelser, grupp, taggar, beskrivning, deluppgifter, bilagor och aktivitetsflödet.

![Detaljpanelen med beskrivning, deluppgifter och kommentarer](../../screenshots/task-pane.desktop.light.png)

- **Öppna den:** klicka på raden (inte på namnet), tryck på **O** (fokus flyttas till panelen), **blanksteg** (titta: panelen öppnas men fokus stannar i listan) eller **Tab+Enter** (redigera namnet i panelen).
- När panelen är öppen byter ↑ och ↓ i listan vilken uppgift den visar. En uppgift som du lägger till medan panelen är öppen visas i panelen så fort du trycker på Enter, så att du kan fortsätta med beskrivningen (klicka i den eller tryck på Tab+R eller Alt+Enter).
- **Beskrivning:** en redigerare som sparar Markdown. Markdown-genvägar fungerar medan du skriver (`# `, `- `, `[] `, `**fetstil**`). Markera text för att få fram formateringsverktygen. **Ctrl+klick** (⌘+klick) öppnar en länk; ett vanligt klick låter dig redigera länktexten. På en telefon eller surfplatta trycker du på en länk för att se adressen: tryck på adressen för att öppna den, eller redigera eller ta bort länken. Långa beskrivningar fälls ihop efter ungefär 12 rader bakom **Visa mer**. Tab+R hoppar till beskrivningen.
- **Verktygsfältet:** **Markera som klar**, **Kopiera länk**, **Duplicera**, **Helskärm** (Tab+X) och **Fler åtgärder** (Ta bort uppgift, Kopiera uppgifts-ID, Öppna i ny flik, Flytta till grupp, Flytta till organisation…).
- Esc går tillbaka till listan, och Esc en gång till stänger panelen. Varje uppgift har en egen länk som du kan spara eller dela.

## Taggar

Taggar hör till en organisation och delas av alla dess medlemmar.

- Skriv `#namn` i ett uppgiftsnamn, eller tryck på **Tab+T** (eller **T** eller **#** när raden är markerad) för att välja taggar. Ett nytt namn skapar taggen.
- Taggarna visas som färgade etiketter efter namnet.
- **Filtrera** i listans rubrik visar bara uppgifter med de taggar du väljer.
- I Organisationsinställningar → **Taggar** kan du byta namn på, färga om, slå ihop och ta bort taggar.

## Markera uppgifter som klara

Klicka i rutan eller tryck på **Ctrl+Enter**. Raden stryks över, ligger kvar en stund och tonas sedan bort. **Ångra** i meddelandet (eller Ctrl+Z) tar tillbaka den till samma plats. En överordnad uppgift kan bli klar även om deluppgifterna är öppna; de påverkas inte.

**Visa klara** i listans rubrik (eller **Skift+H**) visar klara uppgifter gråade där de låg. Klicka i rutan för att öppna en igen. Hur länge en klar uppgift ligger kvar innan den tonas bort ställer du in under [Inställningar](./settings-and-data.md#beteende).

## Listans meny

Knappen **⋯** i listans rubrik har åtgärderna för hela listan: **Lägg till grupp**, **Visa klara**, **Fäll ihop alla grupper** (**Skift+←**), **Fäll ut alla grupper** (**Skift+→**), **Exportera** som JSON eller Markdown och **Skriv ut** (**Ctrl+P**, eller **⌘P** på Mac). Utskriften visar bara listan: grupper, uppgifter med datum, taggar och ansvariga, och deluppgifter indragna. På mobilen finns samma åtgärder överst i menyn **⋯** i sidhuvudet.

## Flytta uppgifter

- **Dra** en rad i handtaget (det syns när du för muspekaren över raden), eller var som helst på raden utom namnet, rutan och datumet. Släpp den mellan uppgifter i valfri grupp, eller på en grupprubrik för att lägga den överst.
- **Med tangentbordet:**

| Tangenter | Flyttar uppgiften |
|---|---|
| Ctrl+↑/Ctrl+↓ | ett steg upp eller ned, även över gruppgränser |
| Ctrl+Skift+↑/Ctrl+Skift+↓ | sist i föregående grupp/först i nästa |
| Alt+Skift+↑/Alt+Skift+↓ | högst upp/längst ned i gruppen |
| M eller Tab+M | till en grupp du väljer (skriv för att filtrera, eller tryck på 1–9) |

Du kan också dra med bara tangentbordet: tabba till radens handtag, lyft med blanksteg, flytta med piltangenterna och släpp med blanksteg.

## Flytta till en annan organisation

Skapade du en uppgift i Personligt som hör till teamet, eller tvärtom? Välj **Flytta till organisation…** i uppgiftens meny **Fler åtgärder** (på mobilen uppgiftens ⋯-meny), eller tryck Ctrl+K och kör kommandot från paletten. När flera uppgifter är markerade finns det i raden längst ned (på mobilen i ⋯-menyn i markeringsläget).

1. Välj organisation och sedan en av dina grupper där (eller tryck Enter en gång till för den första).
2. Uppgiften flyttas med alla sina deluppgifter och hamnar överst i gruppen. Den blir din, får ett nytt nummer i den nya organisationen, och taggarna följer med efter namn (en tagg som organisationen inte har skapas där).
3. Beskrivningen, kommentarerna, aktiviteten och bilagorna följer också med. Om det skulle visa andras kommentarer eller filer för personer som inte kunde se dem förut frågar rooster först.

En deluppgift som flyttas för sig blir en vanlig uppgift i den nya organisationen. De som förlorar uppgiften för att de inte är medlemmar där får veta att den flyttats, men inte vart. **Ångra** flyttar tillbaka den, med sitt gamla nummer. Det krävs en anslutning för att flytta, och du kan bara flytta till organisationer där du är medlem.

## Markera flera uppgifter

Skift-klick eller Skift+↑/↓ markerar ett intervall; Ctrl-klick eller **X** lägger till och tar bort enstaka uppgifter. **Ctrl+A** markerar gruppen, och en gång till allt. När två eller fler är markerade visas ett fält längst ned: **Klar**, **Datum**, **Flytta till**, **Tagga**, **Tilldela** (delade organisationer) och **Ta bort**. Esc avmarkerar.

## Ta bort och papperskorgen

Tryck på **Delete** (eller backsteg) på en markerad rad, eller **Tab+Delete** medan du redigerar. Borttagna uppgifter hamnar i organisationens papperskorg, där de ligger kvar i 30 dagar. Du återställer dem under Inställningar → Data ([Inställningar och dina data](./settings-and-data.md)).

## Ångra och gör om

**Ctrl+Z** ångrar din senaste ändring, och **Ctrl+Skift+Z** (eller Ctrl+Y) gör om den. rooster kommer ihåg de 50 senaste ändringarna under sessionen: skapa, byta namn, sätta datum, flytta, markera som klar, ta bort, tagga och ändringar av grupper. Ångra fungerar även offline. Medan du skriver i ett fält ångrar Ctrl+Z först det du har skrivit.

På Mac använder du ⌘ överallt där det står Ctrl. Alla kortkommandon finns under [Kortkommandon](./keyboard.md).
