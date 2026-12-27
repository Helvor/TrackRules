# Track Rules

Application web pour réviser les règles du roller derby (WFTDA, version de janvier 2025), sur le principe du « code de la route » : séries de questions aléatoires, examen blanc chronométré et texte intégral des règles consultable et recherchable. Disponible en français et en anglais.

## Fonctionnalités

- **Entraînement** : séries aléatoires (10, 20 ou 40 questions), par thème ou toutes thématiques confondues. Les questions jamais vues sont tirées en priorité et l'ordre des réponses est mélangé à chaque fois.
- **Examen blanc** : 20 questions, 30 secondes par question, réussite à 17/20. Choisir une réponse ne suffit pas : elle doit être validée avant la fin. Les règles et les corrections sont inaccessibles dans l’application tant que l’examen est actif. Un examen abandonné ne compte pas dans les statistiques.
- **Reprise de session** : une seule session à la fois, proposée sur l’accueil. Les questions, l’ordre des réponses et la position restent enregistrés dans le navigateur. En examen, la sélection et l’échéance de la question en cours restent inchangées après un changement de langue ou un rechargement. Si l’échéance est dépassée pendant l’absence, la question est comptée fausse au retour ; les suivantes commencent lorsqu’elles sont affichées.
- **Révisions** : reprise des questions ratées (progression enregistrée uniquement dans le navigateur).
- **Règles** : texte intégral (règles, appendices, glossaire, livret de mises en situation) avec les schémas du PDF, recherche par mot-clé ou par numéro (`4.1.2`, `C4.3.D`…). Chaque question renvoie vers la règle correspondante.
- **Écriture** : textes en écriture inclusive (point médian, comme la traduction officielle), avec des options « tout au féminin » et « tout au masculin » plus faciles à lire (dyslexie, lecteurs d'écran), dans la page Réglages.
- **Hors ligne** : installable sur téléphone (PWA), fonctionne sans connexion après la première visite.
- **Français / anglais** : bouton de langue en haut de page. La langue du navigateur est utilisée par défaut, le choix est ensuite mémorisé (`?lang=en` ou `?lang=fr` dans l'adresse force une langue). En anglais, l'interface, les questions et le texte des règles (texte officiel de la WFTDA) sont en anglais. La progression est commune aux deux langues. Un changement de langue explicite met aussi à jour le paramètre d’adresse, s’il est présent.

Site statique sans étape de compilation : HTML, CSS et JavaScript (modules ES).

## Lancer en local

```sh
python3 -m http.server 8000
```

puis ouvrir http://localhost:8000.

## Mise en ligne (GitHub Pages)

Le workflow `.github/workflows/pages.yml` valide les données puis publie le site à chaque push sur `main`.
À faire une seule fois : **Settings → Pages → Build and deployment → Source : GitHub Actions**.

## Ajouter ou modifier des questions

Les questions sont dans `data/questions.json` (français) et `data/questions.en.json` (anglais). Une question traduite garde le même `id` dans les deux fichiers, ce qui permet de conserver la progression quand on change de langue :

```json
{
  "id": "p22",
  "theme": "pack",
  "ref": "2.2.4",
  "q": "Énoncé de la question",
  "a": "Bonne réponse",
  "w": ["Mauvaise réponse 1", "Mauvaise réponse 2", "Mauvaise réponse 3"],
  "why": "Explication affichée après la réponse"
}
```

- `ref` est l'identifiant de la règle : numéro de section (`2.2.4`), mise en situation (`C4.3.D`), section du livret (`C2.2`) ou terme du glossaire (`g-hors-jeu` en français, `g-out-of-play` en anglais). Les numéros de sections et de scénarios sont les mêmes dans les deux langues.
- `img` (facultatif) affiche un schéma de `assets/figures/` sous la question.

Vérifier ensuite avec :

```sh
python3 tools/validate.py
```

Le script contrôle, pour chaque langue, les identifiants, les références aux règles, les réponses, les images et la liste de mise en cache du service worker (`sw.js`). Le workflow refuse de publier si la validation échoue.

La question a15 est explicitement réservée au français : elle cite « Habituel », une définition absente du glossaire anglais officiel de janvier 2025. Elle reste identifiée comme telle lors de la reprise d’une session française en anglais.

Les textes de l'interface sont dans `assets/js/i18n.js` (un dictionnaire par langue).

## Écriture inclusive et options « tout au féminin » / « tout au masculin »

Questions, explications et textes de l'interface s'écrivent en écriture inclusive avec le point médian, comme les règles officielles : `le·la Jammeur·se`, `pénalisé·e`, `ielle`. Pour les mots sans marque, écrire aussi la forme inclusive des déterminants (`son·sa Pivot`, `un·e Capitaine`).

L'option « tout au féminin » (page Réglages, `assets/js/prefs.js`) convertit tous ces textes au chargement avec `assets/js/ecriture.js` : `la Jammeuse`, `pénalisée`, `elle`. Un texte d'interface genré passe par `prefs.w("…")`. Les formes irrégulières sont listées dans `PAIRS` et `PHRASES`. L'option « tout au masculin » fonctionne de la même façon (`masculinize`, `PAIRS_M`, `PHRASES_M`) : `le Jammeur`, `pénalisé`, `il`. Pour vérifier la conversion (plus aucun point médian, réponses toujours distinctes) :

```sh
node tools/check_ecriture.mjs          # --list affiche chaque forme et sa conversion
```

## Mettre à jour les règles

Quand la WFTDA publie une nouvelle version du PDF :

```sh
pip install pymupdf pillow
python3 tools/extract_rules.py            # télécharge le PDF officiel
python3 tools/extract_rules.py regles.pdf # ou utilise un fichier local
python3 tools/validate.py
```

Le script régénère `data/rules.json` et les schémas de `assets/figures/`. Les zones de découpe des schémas (`FIGURES`) sont définies par page dans le script et devront être vérifiées si la mise en page change. Le build Pages (`node tools/build_site.mjs`) inscrit automatiquement le SHA du commit dans `_site/sw.js` : une nouvelle version complète prend le relais une fois les anciens onglets fermés. Le fichier source conserve la valeur `dev` pour le développement local.

Pour la version anglaise, les règles sont extraites du site officiel https://rules.wftda.com (plus fiable que le PDF) :

```sh
pip install beautifulsoup4
python3 tools/extract_rules_en.py            # télécharge la page unique du site
python3 tools/validate.py
```

Le script régénère `data/rules.en.json` et télécharge les schémas officiels en anglais dans `assets/figures/en/`.

## Droits d'auteur

Le texte des règles et les schémas sont © 2025 Women's Flat Track Derby Association (WFTDA), traduction réalisée par l'équipe bénévole de traduction de la WFTDA. Schéma de la piste © 2002 Electra Blu / Amy Sherman, Texas Rollergirls. Sources officielles : https://static.wftda.com/rules/wftda-rules-french.pdf (français) et https://rules.wftda.com (anglais).

Track Rules est un outil d'entraînement non officiel, sans lien avec la WFTDA. Les questions ne sont pas officielles : en cas de doute, le texte des règles fait foi.

Polices embarquées (dans `assets/fonts/`, pour fonctionner hors ligne) : [Big Shoulders Display](https://github.com/xotypeco/big_shoulders) pour les titres et [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next) pour le texte, toutes deux sous licence SIL Open Font License 1.1 (voir `licenses/`).

### Progression et révisions intelligentes

- Couverture : proportion de questions déjà abordées. Précision : proportion de réponses justes sur l’ensemble des tentatives. Maîtrise : trois réussites espacées consécutives ou plus ; une erreur réinitialise cet indicateur.
- Les erreurs sont à revoir immédiatement ; les réussites prévoient un rappel après 1, 3, 7, 14 puis 30 jours. Une bonne réponse avant l’échéance compte pour la précision mais ne rallonge pas l’intervalle. Les erreurs fréquentes et rappels dus sont prioritaires en entraînement, jamais en examen blanc (tirage uniforme).
- Les résultats d'une série permettent de reprendre exclusivement ses erreurs, même en cas de changement de langue pour la question française a15. Un examen abandonné ne compte pas.
- La progression locale v2 est migrée une seule fois vers v3 en conservant la session, les compteurs et les résultats. Les anciennes clés ne sont pas modifiées. Dans Réglages, on peut exporter une sauvegarde JSON (hors session et préférences) puis l'importer après confirmation, uniquement sans session active. L'import n'envoie rien sur un serveur.
- Les figures peuvent être agrandies au clavier ou au toucher. La taille du texte se règle dans Réglages. Le lien de signalement prépare un formulaire GitHub avec l'identifiant et la référence de la question, sans envoi automatique.
