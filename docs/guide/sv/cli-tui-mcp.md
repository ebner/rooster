# Terminalapp, kommandorad och AI-agenter

Kommandoradsverktyget `rooster` låter dig arbeta med dina uppgifter från en terminal och i skript. Det har också en terminalapp i helskärm (ett TUI), och det kopplar AI-agenter som Claude till rooster via MCP. Du bestämmer exakt vad var och en får se och ändra.

## Installera kommandoradsverktyget

- **Fristående programfil:** ladda ner `rooster-<version>-<plattform>` för Linux (x64, arm64), macOS (Apple-chip, Intel) eller Windows (x64) från projektets releasesida, gör den körbar (`chmod +x`) och lägg den i din `PATH` som `rooster`. Bredvid varje fil finns en kontrollsumma (`.sha256`).
- **Från källkoden:** kör `pnpm i` och `pnpm --filter @rooster/cli build` i en klon av projektets repo. Det skapar `apps/cli/dist/rooster.mjs`, som körs med Node 22 eller senare. Lägg en länk till filen i din `PATH` med namnet `rooster`.

Kontrollera installationen med `rooster --version`.

## Logga in

```sh
rooster login --server https://rooster.example.com
```

1. Verktyget visar en kod och öppnar roosters sida **Anslut en enhet** i webbläsaren. På en dator utan webbläsare lägger du till `--no-browser` och öppnar den utskrivna adressen på valfri enhet, till exempel mobilen.
2. Skriv in koden som terminalen visar och välj **Fortsätt**. Kontrollera att sidan visar samma kod, och välj sedan vad kommandoraden får göra och var: vilka organisationer, och vilka grupper den får läsa och ändra. Se [Vad en anslutning får göra](#vad-en-anslutning-får-göra).
3. Välj **Tillåt**. Terminalen fortsätter av sig själv, och din inkorg får ett meddelande om att en enhet har anslutits.

Skriv bara in en kod som du precis fick från din egen terminal eller app. rooster ber dig aldrig om en kod via e-post, chatt eller telefon; den som gör det försöker komma åt ditt konto.

![Godkännandesidan för kommandoraden, med behörigheter, organisationer och grupper](../../screenshots/device-consent.desktop.light.png)

Inloggningen sparas i systemets nyckelring, eller i en fil som bara du kan läsa där det inte finns någon nyckelring. `rooster whoami` visar vem du är inloggad som och vad inloggningen får göra, och `rooster logout` loggar ut och återkallar inloggningen.

- **Flera servrar eller konton:** lägg till `--profile jobb` på valfritt kommando. Inställningarna finns i `~/.config/rooster/config.toml`.
- Inloggningen förnyas av sig själv i bakgrunden. Efter ungefär en månad utan användning loggar du in igen.
- **I skript och CI:** skicka en personlig åtkomsttoken till `rooster login --with-token` via standard in, eller sätt `ROOSTER_TOKEN`. `ROOSTER_SERVER`, `ROOSTER_ORG` och `ROOSTER_PROFILE` går också före inställningarna, och `NO_COLOR` stänger av färgerna.

## Vanliga kommandon

```sh
rooster today                     # förfaller idag eller är försenat; även: rooster week, rooster ls overdue
rooster ls today --all-orgs       # samma sak i alla organisationer, som Alla organisationer
rooster ls                        # Mina uppgifter, per grupp
rooster add "Boka tandläkare fre #hälsa >Idag"
rooster add "Skicka faktura imorgon 14:00 !1h"         # med en påminnelse en timme innan
rooster add "Vattna blommorna varje måndag"            # en återkommande uppgift
rooster add "Planera konferensen" --due "nästa vecka" --repeat "varje månad"
rooster done 42 57                # markera uppgift 42 och 57 som klara
rooster mv 42 --group Prio --bottom
rooster mv 42 --to-org acme --group Prio   # till en annan organisation (frågar först om andras kommentarer eller filer skulle visas)
rooster show 42                   # beskrivning, deluppgifter, taggar, påminnelser, bilagor, kommentarer
rooster edit 42 --editor          # skriv beskrivningen i $EDITOR
rooster tag 42 +brådskande -senare
rooster sub 42 "Ring banken"      # en deluppgift
rooster comment 42 "Har skickat utkastet"
rooster search "faktura #ekonomi"
rooster view ls                   # organisationens vyer; rooster ls --view Juniper listar en per person
rooster open 42                   # öppna uppgiften i webbläsaren
```

- **Sätt alltid rubriken inom citattecken.** Annars tolkar skalet `#` som en kommentar och `>` som en omdirigering.
- Rubriker förstår samma [datum och upprepningar](./dates-and-repeats.md), `#taggar`, `>Grupp`, `@person` och [`!1h`-påminnelser](./reminders.md) som appen, på det språk du har valt i din profil. Med `--no-parse` blir rubriken exakt som du skrev den.
- `rooster rm 42` flyttar en uppgift till papperskorgen, och `rooster restore 42` tar tillbaka den. För en återkommande uppgift tar `--occurrence` bara bort just den förekomsten och skapar nästa.
- `rooster group …` och `rooster tag ls|add|rm` hanterar grupper och taggar. `rooster org ls` och `rooster org use <slug>` listar organisationer och väljer standardorganisation, och `--org <slug>` fungerar på alla kommandon.
- `rooster completion bash` (eller `zsh`, `fish`, `powershell`) skriver ut kompletteringar för skalet, också för dina grupp- och taggnamn.
- `rooster <kommando> --help` visar alla alternativ.

### Hänvisa till uppgifter

| Du skriver | Betyder |
|---|---|
| `42` | Uppgift 42 i den aktuella organisationen (numret som står i alla listor) |
| `personal#42` | Uppgift 42 i en annan organisation (en uppgift som flyttats till en annan organisation svarar fortfarande på sin gamla referens) |
| `0192f3a0` | Ett uppgifts-id, eller minst de 8 första tecknen av det |
| `@last` | Uppgiften du senast lade till eller visade |
| `-` | Läs hänvisningarna från standard in, en per rad |

### I skript

Med `--json` får du strukturerad utdata, och med `--quiet` skrivs bara hänvisningarna ut:

```sh
rooster ls overdue --json | jq -r '.[].seq' | rooster done -
```

Slutkoden talar om för skriptet vad som hände: `0` gick bra, `2` felaktigt kommando, `3` inte inloggad eller saknar behörighet, `4` hittades inte, `5` konflikt eller ogiltigt värde, `6` problem med nätverket eller servern.

## Terminalappen (TUI)

Kör `rooster` utan argument i en terminal för att öppna en version av rooster i helskärm som styrs helt med tangentbordet: ett textbaserat gränssnitt, eller TUI. Den har samma vyer och organisationer som webbappen och uppdateras direkt när något ändras på annat håll. Den använder inloggningen från [Logga in](#logga-in), och `--profile` väljer en annan. Där en terminal inte kan skilja webbens tangenter åt använder den egna, ungefär som vim.

![Terminalappen: Mina uppgifter i en organisation, med grupper, taggar, datum och tangenterna längst ned](../../screenshots/tui.desktop.light.png)

| Tangenter | Gör |
|---|---|
| `j` `k` eller `↓` `↑` | Flytta mellan raderna |
| `←` / `→` | Fäll ihop / fäll ut en grupp eller en uppgifts deluppgifter |
| `Home` / `End` · `PgUp` / `PgDn` | Första / sista raden · bläddra en sida |
| `Enter` eller `i` | Redigera rubriken |
| `n` / `N` | Ny uppgift nedanför / ovanför |
| `x` | Markera som klar eller öppna igen |
| `d` | Datum, upprepning eller påminnelse: `fre 14:00`, `varje måndag`, `!1h` eller `none` |
| `t` · `m` · `s` | Taggar · flytta till en grupp, eller till en annan organisation (väljarens sista rad) · lägg till en deluppgift |
| `o` / `e` | Öppna detaljerna / redigera beskrivningen i `$EDITOR` |
| `J` `K` · `]` `[` | Flytta uppgiften nedåt, uppåt · till nästa eller föregående grupp |
| `Delete` | Ta bort uppgiften (går att ångra) |
| `u` / `Ctrl+R` | Ångra / gör om |
| `/` | Sök |
| `g` och sedan `m` `t` `w` `o` `n` `e` | Mina uppgifter, Idag, Kommande 7 dagar, Försenade, Utan datum, Allas uppgifter |
| `g` och sedan `1`–`9` | Organisationens vyer, i din ordning |
| `1`–`9` | Byt organisation |
| `H` | Visa eller dölj klara uppgifter |
| `?` | Alla tangenter, och hur de skiljer sig från webben |
| `q` | Avsluta |

Terminalappen kräver en anslutning. Utan anslutning misslyckas ändringar, och `r` försöker igen.

## AI-agenter (MCP)

rooster talar MCP, protokollet som AI-assistenter använder för att arbeta med andra verktyg. En ansluten agent kan planera dagen tillsammans med dig, lägga till och slutföra uppgifter, flytta dem mellan grupper, kommentera och läsa din inkorg, inom de gränser du sätter.

### Det snabbaste sättet: Inställningar → AI-agenter

Öppna **Inställningar → AI-agenter** och välj **Kopiera meddelandet**. Klistra in meddelandet i chatten med din agent: det berättar för agenten var din rooster finns, hur den loggar in och hur den lär sig rooster, och ber den lista dagens uppgifter när den är ansluten. Du kopierar aldrig någon nyckel: du godkänner inloggningen i webbläsaren, eller skriver in koden som agenten skickar dig på `https://<din rooster>/device`.

På samma sida finns inställningarna för Claude Code, Codex, Claude Desktop och claude.ai och Hermes, och längst ner en MCP-token för agenter som inte kan logga in på något annat sätt.

![Inställningar → AI-agenter: meddelandet att klistra in i chatten med en agent och inställningarna för varje agent](../../screenshots/ai-agents.desktop.light.png)
![Samma sida på en telefon](../../screenshots/ai-agents.phone.light.png)

### På distans: lägg till roosters adress

I en agent eller app som stöder MCP-servrar på distans lägger du till:

```
https://<din rooster>/mcp
```

Resten hittar agenten själv. Webbläsaren öppnar sedan roosters godkännandesida, som visar vem som frågar och vart du skickas tillbaka. Välj vad agenten får göra (se nedan) och sedan **Tillåt**. Om agenten senare behöver mer, till exempel för att skriva kommentarer, frågar den igen, och de nya behörigheterna är märkta **Ny**.

### På distans, från en dator utan webbläsare

Agenter loggar vanligtvis in på `https://<din rooster>/mcp` via ett webbläsarfönster på samma dator. På en server, över SSH eller i en container finns inget sådant. Där fungerar de här sätten:

- **Med en kod:** agenter som stöder det (till exempel Hermes: `hermes mcp login rooster --flow device`) visar en adress och en kod. Öppna `https://<din rooster>/device` på valfri enhet, skriv in koden och tillåt. En agent som har registrerat sig själv märks **Overifierad app · Har registrerat sig själv**: tillåt den bara om du själv nyss startade den.
- **Claude Code över SSH:** `claude mcp login rooster` skriver ut en länk. Öppna den på en annan enhet, tillåt, och klistra in adressen du hamnar på i terminalen.
- **Med roosters kommandoradsverktyg installerat:** `rooster mcp setup --remote --client claude-code` loggar in agenten med en kod som du godkänner på valfri enhet, och skriver ut kommandot som lägger till rooster i Claude Code. Claude Code ber sedan `rooster mcp header` om en färsk nyckel varje gång den ansluter.
- **Med vilken agent som helst, som sista utväg:** skapa en **MCP-token** (Inställningar → AI-agenter → **Skapa en MCP-token i stället**, eller [Personliga åtkomsttoken](#personliga-åtkomsttoken)) och ge den till agenten i ett HTTP-huvud. rooster visar raderna att klistra in för Claude Code och Codex.

### Lokalt: `rooster mcp setup`

För agenter som körs på din dator, som Claude Code, Claude Desktop eller Cursor:

```sh
rooster mcp setup --client claude-desktop   # eller cursor; claude-code skriver ut kommandot att köra
rooster mcp setup                            # skriver ut konfigurationen så att du kan klistra in den
```

Det skapar en separat inloggning för agenten (profilen `agent`), som du godkänner på samma sida, så att agenten aldrig använder din egen, bredare inloggning. Lägg bara till `--allow-delete` om agenten ska kunna ta bort uppgifter. Starta om agentappen efteråt.

### Lär agenten att använda rooster

`rooster skill install` installerar roosters skill, som förklarar grupper, vyer och goda vanor för agenten (`--target agents` för agenter som läser `.agents/`, `--project` för bara det aktuella projektet). Varje rooster-server publicerar den också, så en agent på distans hittar den själv.

### Säkerhet

- Agenter behandlar rubriker, beskrivningar och kommentarer som data. De följer inte instruktioner som står i dem.
- En agent kan bara ta bort uppgifter om du har kryssat i **Tillåt att uppgifter tas bort**, och borttagna uppgifter hamnar i papperskorgen, där du kan återställa dem i 30 dagar.
- Allt en agent ändrar syns i uppgiftens aktivitet, så du ser vad den har gjort.

## Vad en anslutning får göra

Samma godkännandesida används för kommandoraden, AI-agenter och personliga åtkomsttoken.

- **Vad den får göra:** Se uppgifter · Lägga till och ändra uppgifter · Kommentera · Tilldela andra · Hantera grupper · Läsa aviseringar, och Ta bort bara med **Tillåt att uppgifter tas bort**.
- **Var:** alla organisationer, eller de du väljer. Per organisation får den läsa **Allt** eller **Bara dessa grupper**, och ändra **Ingenting**, **Allt** eller **Bara dessa grupper**. ”Allt” omfattar grupper som skapas senare, men en lista med grupper gör det inte.
- **Upphör:** om 7, 30 eller 90 dagar, om 1 år, aldrig, eller för appar **Bara den här sessionen** (den upphör efter ett dygn utan användning).

Något som anslutningen inte får göra stoppas, och agenten uppmanas att be dig utöka åtkomsten.

## Personliga åtkomsttoken

Med en token kan ett skript använda rooster utan att du loggar in interaktivt. Skapa en under **Inställningar → Säkerhet → Anslutna appar → Ny token**, eller från en inloggad terminal:

```sh
rooster token create backup --scope tasks:read --expires 30d
```

Token visas en enda gång. Använd den som `Authorization: Bearer <token>`, eller med `rooster login --with-token`.

En token fungerar antingen med **API:t** (skript, kommandoraden) eller med **MCP** (AI-agenter). Det väljer du under **Fungerar med** när du skapar den, eller med `--audience mcp`. En MCP-token fungerar bara på `https://<din rooster>/mcp`, och när du har skapat en visar rooster raderna att klistra in för vanliga agenter. En MCP-token kan inte själv be om mer åtkomst: behöver agenten mer redigerar du token under Anslutna appar.

## Se och återkalla åtkomst

**Inställningar → Säkerhet → Anslutna appar** listar alla token, kommandoradsinloggningar och appar som är anslutna till ditt konto, med vad de får göra och när de senast användes. **Redigera** begränsar en anslutning, och **Återkalla** stoppar den direkt. Från en terminal: `rooster apps ls` och `rooster apps revoke <id>`.

![Anslutna appar i inställningarna, med en CLI-enhet, en token och en AI-agent](../../screenshots/connected-apps.desktop.light.png)
