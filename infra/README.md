# Infrastructure Masterpoulet â€” guide de l'Ã©quipe

## Deployment update - 2026-12-05

DEV and PROD GKE infrastructure is deployed.
Each cluster has one e2-small system node and 1-3 e2-standard-2 workers.
ARC is configured for 0-3 ephemeral runners.
Two parallel ARC jobs passed on DEV and PROD.
Worker scale-to-zero remains disabled.
DEV legacy DNS is retired. Fresh PROD uses Cloud DNS.
Earlier dated reports are historical.

DEV: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47436481716
PROD: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47444283126

Guide des trois dÃ©veloppeurs du projet EPITECH **Masterpoulet Serverless Pixel
War**. Commencer ici, puis consulter le [rÃ©seau foundation](foundation/README.md)
ou le [cluster GKE](gke/README.md).

> Les blocs d'application et de destruction sont des procÃ©dures opÃ©rateur,
> pas des instructions Ã  exÃ©cuter maintenant. Coordonner toute intervention
> avec l'Ã©quipe et relire un plan rÃ©cent avant de modifier GCP.

## Table des matiÃ¨res

- [Objectif et architecture](#objectif-et-architecture)
- [Organisation du dÃ©pÃ´t](#organisation-du-dÃ©pÃ´t)
- [Ã‰tat observÃ© et environnements](#Ã©tat-observÃ©-et-environnements)
- [Comprendre Terraform](#comprendre-terraform)
- [RÃ©fÃ©rence des commandes](#rÃ©fÃ©rence-des-commandes)
- [PrÃ©parer Windows et les identitÃ©s](#prÃ©parer-windows-et-les-identitÃ©s)
- [SÃ©lectionner la stack et le backend](#sÃ©lectionner-la-stack-et-le-backend)
- [Planifier et dÃ©ployer](#planifier-et-dÃ©ployer)
- [DÃ©truire et recrÃ©er](#dÃ©truire-et-recrÃ©er)
- [SÃ©curitÃ© et travail en Ã©quipe](#sÃ©curitÃ©-et-travail-en-Ã©quipe)
- [CoÃ»ts et Ã©conomies](#coÃ»ts-et-Ã©conomies)
- [Diagnostic](#diagnostic)
- [Sources et limites](#sources-et-limites)

## Objectif et architecture

Nous gÃ©rons un rÃ©seau GCP et un petit cluster destinÃ© aux **futurs runners GitHub
Actions**. Ce cluster n'est pas la cible d'hÃ©bergement de l'application
serverless. Le dÃ©pÃ´t contient aussi l'application et sa stack Docker Compose
locale ; cela ne prouve pas un dÃ©ploiement cloud de l'application.

L'**Infrastructure as Code** dÃ©crit les ressources dans des fichiers versionnÃ©s.
Terraform compare cette description au rÃ©el et prÃ©pare les changements. Une
revue Git permet de comprendre les choix et de reproduire un environnement,
au lieu de dÃ©pendre d'une suite de clics connue d'une seule personne.

| Outil | RÃ´le |
| --- | --- |
| GCP | Fournit rÃ©seaux, stockage, machines et service Kubernetes managÃ©. |
| Terraform | DÃ©crit et gÃ¨re les ressources GCP, avec un state partagÃ©. |
| Docker | Construit et exÃ©cute des conteneurs ; Compose dÃ©marre l'application locale. |
| Kubernetes / GKE | Orchestre les Pods ; Google gÃ¨re le control plane GKE. |
| Helm | Installe des ensembles de ressources Kubernetes via des charts ; Ã©tape future pour les runners. |
| GitHub Actions | ExÃ©cute les workflows sur des runners ; l'intÃ©gration des runners GKE reste Ã  faire. |

```mermaid
flowchart LR
    Dev["DÃ©veloppeurs : comptes personnels"] --> TF["Terraform local"]
    TF --> FS["State foundation : rÃ©seau"]
    TF --> GS["State GKE : cluster et IAM"]
    TF --> VPC["VPC Masterpoulet"]
    VPC --> Subnet["Subnet : primaire, Pods, Services"]
    Subnet --> Nodes["NÅ“uds privÃ©s GKE : 1 Ã  2 en DEV"]
    Router["Cloud Router"] --> NAT["Configuration Cloud NAT"]
    Nodes --> NAT --> Internet["Internet : sortie"]
    Dev --> DNS["Endpoint DNS : IAM et RBAC"]
    DNS --> CP["Control plane gÃ©rÃ© par Google"]
    CP --> Nodes
    Future["Helm et Actions Runner Controller : futurs"] -.-> Nodes
```

Routerâ€“NAT est une relation de configuration : Cloud Router n'est pas une VM
traversÃ©e par chaque paquet. Le statut rÃ©el des composants est prÃ©cisÃ© ci-dessous.

## Organisation du dÃ©pÃ´t

Fichiers Ã  partager, hors caches, states et plans locaux :

```text
infra/
â”œâ”€â”€ README.md
â”œâ”€â”€ foundation/
â”‚   â”œâ”€â”€ README.md, AUDIT.md
â”‚   â”œâ”€â”€ backend.tf, providers.tf, variables.tf
â”‚   â”œâ”€â”€ main.tf, router.tf, nat.tf, outputs.tf
â”‚   â”œâ”€â”€ dev.tfvars, prod.tfvars, default.tfvars
â”‚   â”œâ”€â”€ backends/dev.hcl, backends/prod.hcl
â”‚   â”œâ”€â”€ check.py, scripts/check.py
â”‚   â””â”€â”€ .gitignore, .terraform.lock.hcl
â”œâ”€â”€ bootstrap/              # WIF + bucket de state, appliquÃ© Ã  la main
â”œâ”€â”€ serverless/functions/   # Discord bot et fonctions, voir son README
â””â”€â”€ gke/
    â”œâ”€â”€ README.md
    â”œâ”€â”€ backend.tf, providers.tf, variables.tf
    â”œâ”€â”€ network.tf, iam.tf, cluster.tf, node-pool.tf, outputs.tf
    â”œâ”€â”€ dev.tfvars, prod.tfvars
    â”œâ”€â”€ backends/dev.hcl, backends/prod.hcl
    â””â”€â”€ .gitignore, .terraform.lock.hcl
```

Les noms sÃ©parÃ©s par des virgules dÃ©signent des fichiers distincts. Chaque
sous-dossier est un module racine autonome, appelÃ© ici une **stack**. `infra/`
n'a pas de `.tf` racine : un plan lancÃ© lÃ  ne gÃ¨re pas les deux stacks.

| Stack | PropriÃ©tÃ© Terraform | DÃ©pendance |
| --- | --- | --- |
| foundation | VPC, subnet et secondaires, Cloud Router, Cloud NAT | Projet, API et bucket existants. |
| gke | Cluster, pool, compte de service et attribution IAM des nÅ“uds | Lit le VPC/subnet existants avec des data sources. |
| bootstrap | APIs IAM, bucket de state, compte de dÃ©ploiement et Workload Identity Federation GitHub | Application **manuelle** avec un compte propriÃ©taire du projet ; hors CI. Voir [bootstrap/README.md](bootstrap/README.md). |
| runners | ContrÃ´leur et scale set ARC des runners GitHub | Cluster GKE existant. |
| serverless/functions | Cloud Functions du bot Discord et du web | Projet et APIs ; indÃ©pendant de foundation, GKE et runners. |
| frontend | Bucket Cloud Storage pour assets statiques du site web, Cloud CDN et Load Balancer HTTP | Projet et APIs ; indÃ©pendant de foundation, GKE et runners. |

`gke` et `runners` ne sont pas dÃ©ployÃ©s par `terraform-deploy.yml`. Ils ont leur propre workflow, `terraform-deploy-runner.yml` (voir [runners/README.md](runners/README.md#dÃ©ployer-les-runners-mÃ©thode-normale)) : il planifie ou applique `gke` (cluster et pool de nÅ“uds des runners) puis `runners`, environnement par environnement, sur des runners hÃ©bergÃ©s par GitHub. La CI les planifie avec les autres racines : le compte de dÃ©ploiement doit pouvoir lire leur state et leurs ressources IAM.

CrÃ©er **foundation puis GKE** ; supprimer **GKE puis foundation**. Les states
sÃ©parÃ©s permettent de supprimer le cluster aprÃ¨s une dÃ©mo sans supprimer le
rÃ©seau. GKE ne lit pas le state foundation et n'en prend pas la propriÃ©tÃ©.
Les verrous sont distincts : ne pas modifier les deux stacks simultanÃ©ment.

## Ã‰tat observÃ© et environnements

**Audit en lecture seule du 23 octobre 2026**, sans nouveau plan ni dÃ©ploiement
pour cette documentation. Ces observations remplacent les anciennes indications
de prÃ©paration ; elles ne constituent pas une garantie permanente de santÃ©.

| Ã‰lÃ©ment | DEV | PROD |
| --- | --- | --- |
| Projet | `masterpoulet-dev` | `masterpoulet-prod` |
| RÃ©seau | VPC/subnet, Router et NAT prÃ©sents et rÃ©fÃ©rencÃ©s dans le state | VPC/subnet, Router et NAT prÃ©sents et rÃ©fÃ©rencÃ©s dans le state |
| Plages secondaires | PrÃ©sentes : Pods `10.16.0.0/21`, Services `10.16.8.0/24` | DÃ©clarÃ©es : `10.32.0.0/21`, `10.32.8.0/24` ; absentes du subnet observÃ© |
| GKE | `masterpoulet-dev-gke`, RUNNING, `europe-west1-b`, un nÅ“ud observÃ© | Configuration prÃ©parÃ©e ; inventaire bloquÃ© par l'API GKE dÃ©sactivÃ©e, dÃ©ploiement non confirmÃ© |
| Autoscaling | ActivÃ© 1â€“2 sur github-runners ; montÃ©e/descente non dÃ©montrÃ©e par cet audit | Exemple Ã  revoir avant utilisation |
| Helm / runners | Aucun dÃ©ploiement dÃ©fini par ces stacks ; fonctionnement non vÃ©rifiÃ© | Non dÃ©finis par ces stacks |

### Backends et states

Tous utilisent le workspace **default**. Les chemins backend sont relatifs Ã 
chaque stack. Toutes les stacks utilisent `prod` pour PROD (fichiers et prÃ©fixes GCS).

| Stack / cible | Fichier backend | Bucket | PrÃ©fixe | Objet state |
| --- | --- | --- | --- | --- |
| foundation DEV | backends/dev.hcl | masterpoulet_bucket | foundation/dev | foundation/dev/default.tfstate |
| foundation PROD | backends/prod.hcl | masterpoulet_prod_bucket | foundation/prod | foundation/prod/default.tfstate |
| GKE DEV | backends/dev.hcl | masterpoulet_bucket | gke/dev | gke/dev/default.tfstate |
| GKE PROD | backends/prod.hcl | masterpoulet_prod_bucket | gke/prod | gke/prod/default.tfstate |
| frontend DEV | backends/dev.hcl | masterpoulet_bucket | frontend/dev | frontend/dev/default.tfstate |
| frontend PROD | backends/prod.hcl | masterpoulet_prod_bucket | frontend/prod | frontend/prod/default.tfstate |

Les trois premiers objets ont Ã©tÃ© trouvÃ©s. Aucun objet trouvÃ© Ã  `gke/prod` ne
prouve pas l'absence de ressources hors Terraform. Les buckets existent, ne sont
gÃ©rÃ©s par aucune des deux stacks et restent aprÃ¨s destruction. Leur rÃ©gion
`europe-west1` est indÃ©pendante des subnets. Versioning et protections avaient
Ã©tÃ© vÃ©rifiÃ©s lors de leur prÃ©paration ; contrÃ´ler leur configuration actuelle
avant toute modification. Un state prÃ©sent n'est pas une preuve d'absence de dÃ©rive.

## Comprendre Terraform

Une **ressource** est un objet crÃ©Ã©, modifiÃ© ou supprimÃ© par la stack, comme
`google_compute_subnetwork.subnet`. Une **data source** lit sans gÃ©rer :
`data.google_compute_subnetwork.subnet` permet Ã  GKE de rÃ©utiliser le rÃ©seau.

Le **provider** traduit le code en appels API. Les stacks utilisent
`hashicorp/google`, contrainte `~> 7.0`, verrouillÃ© en `7.46.1` par leurs
`.terraform.lock.hcl`. Ces locks et leurs empreintes doivent Ãªtre versionnÃ©s.
Terraform CLI doit respecter `>= 1.6.0, < 2.0.0`.

Les **variables** dÃ©crivent les paramÃ¨tres dans `variables.tf`. `dev.tfvars`
et `prod.tfvars` apportent les valeurs ; ils nÃ©cessitent
`-var-file` et ne sont pas chargÃ©s automatiquement. Les providers dÃ©finissent
`project = var.project_id` : le projet actif gcloud ne remplace pas cette valeur.

Le **backend GCS** partage le **state**, correspondance entre adresses Terraform
et objets GCP. `backend.tf` est gÃ©nÃ©rique ; `init -backend-config` sÃ©lectionne
bucket et prÃ©fixe. Le state peut contenir des donnÃ©es sensibles : ne pas le
publier, le modifier Ã  la main, ni en crÃ©er un second pour les mÃªmes objets.

GCS fournit le **verrouillage** : une opÃ©ration incompatible attend ou Ã©choue.
Utiliser `-lock-timeout=60s` et prÃ©venir l'Ã©quipe ; ne pas contourner le lock avec
`-lock=false` ou `force-unlock`. Seule exception : les `plan` de la CI des pull
requests (`ci.yml`) tournent en `-lock=false`, car ils n'Ã©crivent jamais le state et
une exÃ©cution annulÃ©e par un nouveau push laissait le verrou en place (voir
[Troubleshoot](../docs/Troubleshoot.md#stale-terraform-lock-from-a-cancelled-ci-run)).
Un verrou ne rÃ©sout pas les conflits Git et ne synchronise pas deux stacks diffÃ©rentes.

Les **outputs** donnent des informations issues du state : identifiant de
subnet, nom du cluster ou commande de connexion. Ils peuvent manquer aprÃ¨s un
Ã©chec partiel. Le code est l'**Ã©tat souhaitÃ©**, GCP l'**Ã©tat rÃ©el**. `plan` lit
les Ã©carts : `+` crÃ©ation, `~` modification en place, `-` suppression, `-/+`
remplacement. `validate` ne teste pas tous les droits, quotas ou rÃ¨gles GCP.

## RÃ©fÃ©rence des commandes

Ces commandes sont **natives de Terraform**, pas des scripts de l'Ã©quipe.
Exemples depuis la stack et le backend DEV correctement sÃ©lectionnÃ©s :

| Commande | UtilitÃ© / quand | Effet GCP | PrÃ©caution |
| --- | --- | --- | --- |
| `terraform init -reconfigure -backend-config="backends/dev.hcl"` | Initialisation ou changement explicite de backend. | AccÃ¨s au stockage d'Ã©tat ; providers installÃ©s localement, aucun cluster dÃ©ployÃ©. | VÃ©rifier bucket/prÃ©fixe ; aucune migration entre stacks/environnements. |
| `terraform fmt` | Formater avant revue. | Aucun, fichiers locaux modifiÃ©s. | Relire le diff. |
| `terraform fmt -check -recursive` | ContrÃ´ler le format, notamment en CI. | Aucun. | Corriger localement si Ã©chec. |
| `terraform validate` | VÃ©rifier types et cohÃ©rence aprÃ¨s init. | Aucun dÃ©ploiement. | SuccÃ¨s diffÃ©rent d'un apply garanti. |
| `terraform plan -var-file="dev.tfvars"` | PrÃ©visualiser les changements. | Lectures API et lock temporaire du state. | Plan pÃ©rissable, pas une application. |
| `terraform apply` | Planifier puis demander confirmation d'application. | Ã‰crit dans GCP et le state. | Relire la cible avant de rÃ©pondre yes. |
| `terraform apply "dev.tfplan"` | Appliquer un plan enregistrÃ©/revu. | Ã‰crit dans GCP et le state. | **Pas de nouvelle demande yes** ; confirmer avant la commande. |
| `terraform plan -destroy -var-file="dev.tfvars"` | PrÃ©visualiser le nettoyage. | Lecture, aucune suppression. | Examiner sauvegardes et dÃ©pendances. |
| `terraform destroy -var-file="dev.tfvars"` | Calculer puis confirmer une suppression. | Supprime les ressources gÃ©rÃ©es. | Destructif ; prÃ©fÃ©rer le plan enregistrÃ© dÃ©crit plus bas. |
| `terraform state list` | Lister les adresses du state choisi. | Lit le state. | Ne prouve pas la santÃ© des ressources. |
| `terraform state show google_service_account.nodes` | Inspecter cette identitÃ© dans le state GKE. | Lit le state. | Sortie potentiellement sensible. |
| `terraform show "dev.tfplan"` | Relire le plan local ; sans argument, afficher le state. | Aucun dÃ©ploiement. | Ne pas publier son contenu sensible. |
| `terraform output` | Consulter les outputs. | Lit le state. | -json/-raw peuvent rÃ©vÃ©ler des valeurs sensibles. |

Un plan rÃ©ussi renvoie 0 mÃªme s'il prÃ©voit des changements. Avec
`-detailed-exitcode` : **0 = aucun changement, 1 = erreur, 2 = changements prÃ©vus**.
Les procÃ©dures ci-dessous n'utilisent pas cette option, pour garder un contrÃ´le
simple des erreurs PowerShell.

## PrÃ©parer Windows et les identitÃ©s

Installer [Git pour Windows](https://git-scm.com/download/win),
[Terraform CLI](https://developer.hashicorp.com/terraform/install) et
[Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk).
Avec Chocolatey **dÃ©jÃ  installÃ©**, l'installation Terraform peut se faire dans
un PowerShell administrateur :

```powershell
choco install terraform
```

Sans Chocolatey, dÃ©compresser le ZIP Windows officiel de Terraform et ajouter
le dossier de terraform.exe au PATH. Respecter la version requise par le dÃ©pÃ´t.
Pour Google Cloud CLI, lancer l'installateur officiel, suivre les Ã©crans et
rouvrir PowerShell :

```powershell
$gcloudInstaller = Join-Path $env:TEMP 'GoogleCloudSDKInstaller.exe'
Invoke-WebRequest -Uri 'https://dl.google.com/dl/cloudsdk/channels/rapid/GoogleCloudSDKInstaller.exe' -OutFile $gcloudInstaller
Start-Process -FilePath $gcloudInstaller -Wait
```

Installer les outils Kubernetes et vÃ©rifier le PATH :

```powershell
gcloud.cmd components install kubectl gke-gcloud-auth-plugin
if ($LASTEXITCODE -ne 0) { throw 'Installation Kubernetes incomplÃ¨te.' }
git --version
terraform version
gcloud.cmd version
kubectl version --client
gke-gcloud-auth-plugin --version
```

Si le gestionnaire de composants gcloud est dÃ©sactivÃ© par le distributeur,
suivre son mode d'installation et le [guide d'accÃ¨s GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cluster-access-for-kubectl).
Helm, Docker et Nix ne sont pas nÃ©cessaires pour seulement consulter GKE ou
utiliser Terraform. Docker/Podman sert au dÃ©veloppement local ; Helm viendra
avec les runners.

`gcloud.cmd` est le lanceur Windows du mÃªme CLI. Il Ã©vite l'erreur Â« running
scripts is disabled Â» de gcloud.ps1, sans abaisser la politique PowerShell globale.
Chaque dÃ©veloppeur s'authentifie avec **son propre compte** :

```powershell
gcloud.cmd auth login
if ($LASTEXITCODE -ne 0) { throw 'Connexion gcloud Ã©chouÃ©e.' }
gcloud.cmd auth application-default login
if ($LASTEXITCODE -ne 0) { throw 'Connexion ADC Terraform Ã©chouÃ©e.' }
gcloud.cmd auth list
gcloud.cmd config get-value project
```

`auth login` sert Ã  gcloud et, par dÃ©faut, au plugin kubectl ; `application-default
login` fournit les **ADC de Terraform**. Les identitÃ©s peuvent diffÃ©rer : vÃ©rifier
les deux en cas de 403. Ne pas afficher les jetons ni copier les credentials
d'un collÃ¨gue. Les commandes passent --project explicitement : aucun changement
du projet gcloud actif n'est nÃ©cessaire.

| Besoin | AccÃ¨s Ã  faire attribuer par un administrateur |
| --- | --- |
| State et locks | AccÃ¨s objets au bucket concernÃ©, typiquement roles/storage.objectAdmin au niveau bucket ; accÃ¨s mÃ©tadonnÃ©es si nÃ©cessaire Ã  l'outil. |
| RÃ©seau foundation | Permissions Compute rÃ©seau/subnet/Router/NAT adaptÃ©es ; Network Admin seulement si ce pÃ©rimÃ¨tre est approuvÃ©. |
| GKE | Permissions de gestion GKE et iam.serviceAccounts.actAs sur le compte des nÅ“uds. |
| CrÃ©ation du compte et son IAM | Permissions de crÃ©ation d'identitÃ© et de modification ciblÃ©e de politique IAM ; opÃ©ration rÃ©servÃ©e aux personnes autorisÃ©es. |
| Kubernetes | AccÃ¨s au cluster, container.clusters.connect pour le DNS, puis autorisations sur les ressources Kubernetes voulues. |
| Facturation | Permissions distinctes pour consulter coÃ»ts, budgets et crÃ©dits. |

**Ne pas donner Owner Ã  tous.** L'accÃ¨s au bucket n'autorise pas Ã  crÃ©er un
cluster, et l'accÃ¨s Kubernetes ne donne pas accÃ¨s au state. Les stacks n'activent
pas d'API, ne lient pas la facturation et ne crÃ©ent pas les buckets. Un opÃ©rateur
autorisÃ© doit vÃ©rifier ces prÃ©requis, les quotas et les agents de service GKE.
Ne pas contourner une erreur de permission en ajoutant des rÃ´les gÃ©nÃ©raux.

## SÃ©lectionner la stack et le backend

Le couple est **backends/dev.hcl + dev.tfvars** pour DEV. Pour PROD, foundation
et GKE utilisent **backends/prod.hcl + prod.tfvars**. Depuis un dossier du dÃ©pÃ´t, choisir la cible
dans les deux premiÃ¨res lignes. Ce bloc initialise **GKE DEV** :

```powershell
$infraStack = 'gke'       # foundation ou gke
$infraEnv = 'dev'         # dev ou prod
if ($infraStack -notin @('foundation', 'gke') -or $infraEnv -notin @('dev', 'prod')) { throw 'Cible invalide.' }
$infraRepoRoot = git rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0) { throw 'Ouvrir un dossier du dÃ©pÃ´t Git.' }
Set-Location (Join-Path $infraRepoRoot "infra/$infraStack")
Get-Content "backends/$infraEnv.hcl"
Get-Content "$infraEnv.tfvars"
terraform init -reconfigure -backend-config="backends/$infraEnv.hcl" -input=false
if ($LASTEXITCODE -ne 0) { throw 'Ã‰chec init : ne pas continuer.' }
$infraWorkspace = terraform workspace show
if ($LASTEXITCODE -ne 0 -or $infraWorkspace -ne 'default') { throw 'Workspace default requis.' }
$infraBackend = Get-Content .terraform/terraform.tfstate -Raw | ConvertFrom-Json
$infraBucket = if ($infraEnv -eq 'dev') { 'masterpoulet_bucket' } else { 'masterpoulet_prod_bucket' }
if ($infraBackend.backend.type -ne 'gcs' -or $infraBackend.backend.config.bucket -ne $infraBucket -or $infraBackend.backend.config.prefix -ne "$infraStack/$infraEnv") { throw 'Backend inattendu.' }
terraform state list
if ($LASTEXITCODE -ne 0) { throw 'Lecture du state impossible.' }
```

Le fichier local `.terraform/terraform.tfstate` est la mÃ©tadonnÃ©e du backend,
pas le state distant des ressources. N'afficher que ses champs utiles, jamais
d'Ã©ventuels credentials. `-reconfigure` choisit un backend sans migrer les Ã©tats.
Ne jamais accepter une migration DEVâ†’PROD ou foundationâ†’GKE.

Pour passer Ã  PROD dans la mÃªme stack, revoir les valeurs et rÃ©exÃ©cuter le bloc
de sÃ©lection avec `$infraEnv = 'prod'`, aprÃ¨s accord de l'Ã©quipe. Le couple
complet dÃ©pend de la stack :

```powershell
terraform init -reconfigure -backend-config="backends/$infraEnv.hcl" -input=false
if ($LASTEXITCODE -ne 0) { throw 'Ã‰chec init PROD.' }
terraform plan -var-file="$infraEnv.tfvars" -input=false -lock-timeout=60s
```

Avant les procÃ©dures gÃ©nÃ©riques suivantes, rÃ©exÃ©cuter le bloc de sÃ©lection avec
$infraEnv='prod' si PROD est voulu : ne pas laisser les variables PowerShell sur DEV.
Le retour DEV exige dev.hcl puis dev.tfvars. Un nouveau terminal ne rÃ©initialise
pas le backend mÃ©morisÃ© dans `.terraform/`. Un mauvais couple peut viser un
mauvais projet ou enregistrer des ressources dans le mauvais state : **arrÃªter au
premier doute**, sans apply, import ou modification manuelle du state.

## Planifier et dÃ©ployer

### VÃ©rifier et enregistrer le plan

AprÃ¨s le bloc de sÃ©lection, conserver son dossier et ses variables :

```powershell
terraform fmt -recursive
if ($LASTEXITCODE -ne 0) { throw 'Formatage Ã©chouÃ©.' }
terraform fmt -check -recursive
if ($LASTEXITCODE -ne 0) { throw 'Format incorrect.' }
terraform validate
if ($LASTEXITCODE -ne 0) { throw 'Configuration invalide.' }
$infraPlanFile = "$infraEnv.tfplan"
terraform plan -var-file="$infraEnv.tfvars" -input=false -lock-timeout=60s -out="$infraPlanFile"
if ($LASTEXITCODE -ne 0) { throw 'Plan Ã©chouÃ© : aucune application.' }
terraform show "$infraPlanFile"
if ($LASTEXITCODE -ne 0) { throw 'Plan illisible.' }
```

Relire projet, zone, crÃ©ations, coÃ»ts, modifications et remplacements. Sur une
infrastructure alignÃ©e, attendre Â« No changes Â». Sur une stack vide, le plan
crÃ©e les ressources dÃ©finies ; les anciens rÃ©sumÃ©s ne sont pas des rÃ©sultats
universels. Refaire le plan si code, state ou contexte a changÃ©.

### Appliquer aprÃ¨s revue et coordination

Le plan enregistrÃ© contient les variables ; ne pas ajouter -var-file Ã  son apply.
Le binaire **ne redemande pas yes** : cette procÃ©dure ajoute une confirmation :

```powershell
$infraConfirmation = Read-Host "Appliquer le plan revu $infraStack/$infraEnv ? Saisir APPLIQUER"
if ($infraConfirmation -cne 'APPLIQUER') { throw 'Application annulÃ©e.' }
terraform apply "$infraPlanFile"
if ($LASTEXITCODE -ne 0) { throw 'Application partielle possible : inspecter le state et refaire un plan.' }
terraform output
terraform state list
terraform plan -var-file="$infraEnv.tfvars" -input=false -lock-timeout=60s
```

Sans plan enregistrÃ©, `terraform apply -var-file="dev.tfvars"` calcule un plan
et demande normalement yes. Ne pas utiliser -auto-approve. Un apply n'est pas
une transaction : un compte peut Ãªtre crÃ©Ã© alors que le cluster Ã©choue. Lire
le state, corriger l'erreur et refaire un plan, sans supprimer manuellement les
objets dÃ©jÃ  gÃ©rÃ©s. ComplÃ©ter par les contrÃ´les GCP/Kubernetes des guides de stack.

## DÃ©truire et recrÃ©er

### PrÃ©visualiser le nettoyage

Pour Ã©conomiser aprÃ¨s une dÃ©mo, sÃ©lectionner **gke / dev** dans le bloc init.
PrÃ©venir l'Ã©quipe, arrÃªter les jobs, sauvegarder les donnÃ©es et examiner PVC/PV,
Services LoadBalancer, Ingress et IP rÃ©servÃ©es. Leur cycle de vie peut diffÃ©rer
des ressources Terraform. Depuis la stack sÃ©lectionnÃ©e :

```powershell
$infraDestroyPlan = "$infraEnv-destroy.tfplan"
terraform plan -destroy -var-file="$infraEnv.tfvars" -input=false -lock-timeout=60s -out="$infraDestroyPlan"
if ($LASTEXITCODE -ne 0) { throw 'Ã‰chec plan de nettoyage.' }
terraform show "$infraDestroyPlan"
```

Aucune suppression n'a encore lieu. VÃ©rifier stack, projet et dÃ©pendances.
DEV GKE a deletion_protection=false ; cela autorise une suppression sans la
dÃ©clencher. PROD garde true : il faut une modification revue puis appliquÃ©e
de la protection avant de pouvoir supprimer le cluster via Terraform.

### Confirmer et supprimer

```powershell
$infraConfirmation = Read-Host "SUPPRESSION de $infraStack/$infraEnv : saisir SUPPRIMER"
if ($infraConfirmation -cne 'SUPPRIMER') { throw 'Suppression annulÃ©e.' }
terraform apply "$infraDestroyPlan"
if ($LASTEXITCODE -ne 0) { throw 'Nettoyage incomplet : examiner dÃ©pendances et state.' }
terraform state list
```

La commande native `terraform destroy -var-file="dev.tfvars"` calcule aussi
un plan de suppression et demande normalement yes. Le plan enregistrÃ© sÃ©pare
mieux prÃ©paration et revue. **Supprimer GKE avant foundation** ; ne pas supprimer
foundation si d'autres utilisateurs dÃ©pendent du rÃ©seau. Conserver les buckets,
les Ã©tats et leurs versions pour l'historique et la rÃ©cupÃ©ration.

### RecrÃ©er

Conserver code et buckets, puis reprendre init/plan/apply ordinaires : foundation
si nÃ©cessaire, ensuite GKE. Revoir API, quotas, IAM et plages IP. GÃ©nÃ©rer un
nouveau plan aprÃ¨s destruction, sans rÃ©utiliser un ancien binaire. Ne pas crÃ©er
un state parallÃ¨le pour adopter des objets dÃ©jÃ  gÃ©rÃ©s. Renouveler kubeconfig
avec get-credentials --dns-endpoint aprÃ¨s recrÃ©ation GKE.

## SÃ©curitÃ© et travail en Ã©quipe

Comptes Google, ADC, kubeconfig, outils et backend sÃ©lectionnÃ© sont locaux Ã 
chaque PC. Les ressources et states sont partagÃ©s. Un collÃ¨gue accÃ¨de directement
Ã  GCP : le PC du crÃ©ateur peut Ãªtre Ã©teint.

Ne jamais committer clÃ©s privÃ©es, jetons, credentials, kubeconfig, .env, states,
caches .terraform/ ou plans. Les .gitignore excluent states et *.tfplan, mais
ne filtrent pas tous les secrets possibles. Les tfvars actuels ne contiennent
que de la configuration publique. Versionner les locks providers. Marquer une
variable sensitive n'autorise pas Ã  publier sa valeur dans un tfvars.

**IAM GCP** contrÃ´le projets, API et ressources ; **RBAC Kubernetes** contrÃ´le
les opÃ©rations sur Pods, namespaces, etc. GKE intÃ¨gre aussi certaines permissions
IAM pour Kubernetes : vÃ©rifier les droits effectifs des deux cÃ´tÃ©s. Le service
account des nÅ“uds n'est pas un compte Kubernetes ni une identitÃ© gÃ©nÃ©rale de job.

| FÃ©dÃ©ration | Situation du dÃ©pÃ´t |
| --- | --- |
| Workload Identity Federation pour GKE | ConfigurÃ©e sur cluster et Metadata Server du pool ; liaisons/droits des futurs workloads Ã  dÃ©finir. |
| OIDC GitHubâ†’GCP pour Terraform | Aucun pool/provider de fÃ©dÃ©ration ou workflow de dÃ©ploiement Terraform GCP dÃ©fini ici ; Ã©tape future, sans clÃ©s longues durÃ©es. |
| OIDC de signature d'images | release-to-ghcr utilise id-token: write et cosign keyless ; ce n'est pas une connexion Terraform Ã  GCP. |

Suivre [CONTRIBUTOR.md](../CONTRIBUTOR.md) : branche feat/..., PR vers main,
Conventional Commits, issue liÃ©e, revue et CI verte. Ne pas travailler directement
sur main. [AGENTS.md](../AGENTS.md) impose notamment GitNexus avant Ã©dition et
l'analyse des changements avant commit. Une branche Git n'isole pas les ressources
GCP : annoncer cible, plan et fenÃªtre d'intervention Ã  l'Ã©quipe avant apply/destroy.

Le trailer **Signed-off-by** (`git commit -s`) est une attestation, pas une
signature cryptographique. Celle-ci peut utiliser GPG ou SSH. Le dÃ©pÃ´t documente
SSH avec gpg.format=ssh et commit.gpgsign=true : le nom de l'option Git n'impose
pas une clÃ© GPG. Les hooks exigent le sign-off et avertissent si la signature
est dÃ©sactivÃ©e. Configurer sa propre clÃ© selon CONTRIBUTOR.md ; ne partager
aucune clÃ© privÃ©e. Aucun commit n'est nÃ©cessaire pour consulter le cluster.

Le job Terraform de [ci.yml](../.github/workflows/ci.yml) exÃ©cute
`fmt -check -recursive -diff infra/`, puis `init -backend=false` et validate
pour les modules dont les .tf sont **suivis par Git**. Il n'exÃ©cute aucun plan
GCP ou apply et ne valide ni les permissions ni les coÃ»ts rÃ©els. Un fichier
non suivi n'est pas disponible dans le checkout CI. Les workflows de release
construisent/publient les images GHCR ; ils ne prouvent pas l'utilisation de
runners GKE. Ne pas modifier la CI pour contourner une erreur locale.

## CoÃ»ts et Ã©conomies

**Des nÅ“uds sans jobs restent facturables.** Le minimum de 1 interdit une descente
Ã  zÃ©ro par le cluster autoscaler. La limite actuelle 1â€“2 rÃ©duit la capacitÃ©
persistante mais n'est pas un plafond de dÃ©penses pour le projet entier.

| Poste | Facturation possible | AprÃ¨s suppression de GKE |
| --- | --- | --- |
| VM | 1â€“2 e2-standard-2 en fonctionnement, mÃªme inoccupÃ©es. | Normalement supprimÃ©es avec le pool ; contrÃ´ler Compute Engine. |
| Disques | 30 Go pd-standard par nÅ“ud ; futurs volumes. | Les futurs volumes peuvent rester selon leur politique. |
| Gestion GKE | Frais de control plane. | ArrÃªtent avec la suppression du cluster. |
| NAT / IPv4 / rÃ©seau | Passerelle, IP utilisÃ©es, volume traitÃ© et sortie Internet. | Foundation reste ; vÃ©rifier IP et usages restants. |
| GCS | States, versions et opÃ©rations. | Buckets volontairement conservÃ©s. |
| Logs / mÃ©triques | Ingestion et rÃ©tention au-delÃ  des franchises. | Les donnÃ©es conservÃ©es peuvent continuer Ã  coÃ»ter. |
| Futurs load balancers / IP / stockage | CrÃ©ations par les workloads, non dÃ©finies aujourd'hui par les stacks. | Ã€ inventorier explicitement aprÃ¨s nettoyage. |

Au 23 octobre 2026 : gestion GKE affichÃ©e Ã  **0,10 USD/heure**, crÃ©dit GKE mensuel
possible de **74,40 USD par compte de facturation** pour un cluster zonal selon
Ã©ligibilitÃ© et autres usages. Ce crÃ©dit ne paie pas VM, disques ou NAT. Les crÃ©dits
Ã©tudiants/promotionnels ont leurs propres limites et Ã©chÃ©ances : ne pas supposer
leur disponibilitÃ©. Voir la [tarification GKE](https://cloud.google.com/kubernetes-engine/pricing).

Public NAT comprend notamment, jusqu'Ã  32 VM, 0,0014 USD/VM utilisatrice/heure,
0,005 USD/IPv4 NAT/heure et 0,045 USD/GiB traitÃ©, plus la sortie Internet. Tarifs
indicatifs en USD Ã  revÃ©rifier selon devise et contrat ; l'allocation automatique
peut utiliser plusieurs IP. Voir la [tarification rÃ©seau](https://cloud.google.com/vpc/network-pricing).

Le budget mensuel du projet est dÃ©fini en code dans `bootstrap/budget.tf`
(`budget_amount` dans le tfvars, crÃ©dits exclus, alertes par e-mail Ã  50 %, 90 %
et 100 % de la dÃ©pense rÃ©elle et Ã  100 % de la prÃ©vision ; voir
[bootstrap/README.md](bootstrap/README.md#budget-alert)). Le nombre de nÅ“uds est
plafonnÃ© par le `max_node_count` du pool des runners (`gke/node-pool.tf`), et chaque
fonction par son `max_instances` (`serverless/functions/functions.tf`). **Un budget d'alerte ne coupe pas
automatiquement les ressources ou les dÃ©penses** : aucun automatisme de coupure
n'est dÃ©fini par nos stacks. Ne pas confondre
une alerte avec des mÃ©canismes spÃ©cifiques de limitation disponibles pour
certains services. Voir les [budgets Cloud Billing](https://docs.cloud.google.com/billing/docs/how-to/budgets).

AprÃ¨s la dÃ©mo, sauvegarder et [supprimer GKE proprement](#dÃ©truire-et-recrÃ©er),
puis inventorier les ressources restantes. Ne pas dÃ©truire le rÃ©seau d'un collÃ¨gue.

## Diagnostic

| SymptÃ´me | Cause probable | Action |
| --- | --- | --- |
| Init rÃ©ussit dans un dossier vide, rien Ã  planifier | Commande lancÃ©e dans infra/ au lieu d'une stack. | Se placer dans infra/foundation/, infra/gke/ ou infra/serverless/functions/, lire les .tf. |
| Backend initialization required / backend diffÃ©rent | MÃ©tadonnÃ©es locales d'une autre cible. | Relire backend/tfvars et init -reconfigure ; aucune migration. |
| Plan crÃ©ant/supprimant tout dans un projet inattendu | Mauvais state, mauvais couple, application partielle. | Stopper et vÃ©rifier bucket/prÃ©fixe/workspace/projet ; aucun reset/import improvisÃ©. |
| Validate Ã©choue | Provider absent, mauvais type, bloc ou conflit. | Lire l'erreur, corriger ou initialiser les providers. |
| Validate rÃ©ussit mais plan/apply Ã©choue | API, IAM, quotas ou rÃ¨gle GCP non testÃ©s localement. | Traiter la cause d'origine ; un plan partiel n'est pas un succÃ¨s. |
| SERVICE_DISABLED | API absente dans le projet visÃ©. | APIs & Services ; activation par opÃ©rateur autorisÃ©. Une liste en erreur n'est pas une liste vide. |
| 403 / Permission denied | Mauvaise identitÃ© gcloud/ADC ou droits insuffisants. | VÃ©rifier identitÃ©s et permissions ciblÃ©es, sans donner Owner. |
| Bucket absent/inaccessible | Mauvais nom, accÃ¨s refusÃ© ou bucket manquant. | Comparer au tableau des backends ; ne pas crÃ©er de remplacement improvisÃ©. |
| State verrouillÃ© | Processus ou collÃ¨gue actif. | Attendre/coordonner ; ne pas forcer le dÃ©verrouillage sans diagnostic. |
| Too many command line arguments | Argument mal transmis sous PowerShell. | Copier les options entre guillemets, par exemple -var-file="dev.tfvars". |
| Running scripts is disabled pour gcloud | SÃ©lection du lanceur gcloud.ps1. | Utiliser gcloud.cmd. |
| Plugin GKE introuvable | gke-gcloud-auth-plugin absent du PATH. | Installer le composant, rouvrir le terminal, tester --version. |
| kubectl timeout / Unauthorized / Forbidden | Endpoint, identitÃ© ou autorisations. | Suivre le [diagnostic Kubernetes](gke/README.md#diagnostic-kubernetes). |
| node_locations contient la zone d'origine | Zone principale rÃ©pÃ©tÃ©e dans node_locations du cluster zonal. | Cluster : location=var.zone sans node_locations ; pool : [var.zone]. Voir [le dÃ©tail](gke/README.md#erreur-node_locations). |

## Sources et limites

Les noms viennent des fichiers rÃ©els ; l'Ã©tat datÃ© vient d'inventaires GCP et
lectures de states. Aucun secret n'est reproduit. Cet audit documentaire n'a
pas configurÃ© kubectl, lancÃ© de test de charge, installÃ© de runner ni vÃ©rifiÃ©
les rÃ©seaux extÃ©rieurs aux projets ou les droits des trois comptes de l'Ã©quipe.

[foundation/AUDIT.md](foundation/AUDIT.md) conserve les Ã©tapes et erreurs des
22â€“23 octobre 2026 : ses constats anciens ne dÃ©crivent pas tous le statut actuel.
Les anciens plans sont documentÃ©s comme historiques, jamais comme garanties.

RÃ©fÃ©rences : [backend GCS et verrouillage](https://developer.hashicorp.com/terraform/language/backend/gcs),
[commandes Terraform](https://developer.hashicorp.com/terraform/cli/commands),
[accÃ¨s kubectl](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cluster-access-for-kubectl).
