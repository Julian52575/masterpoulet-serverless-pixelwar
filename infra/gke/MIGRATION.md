# Migration opérateur GKE — DEV puis PROD

Procédure du **4 décembre 2026**, depuis la racine du dépôt, dans PowerShell.
Le [rapport de validation](VALIDATION-2026-12-04.md) donne les résultats réels.
L'opérateur exécute les apply après lecture de chaque plan ; aucun apply ni
destroy n'a été exécuté pendant cette préparation. Les ciblages sont réservés
à cette migration et sont suivis de plans complets.

La décision confirmée est **system = 1 e2-medium fixe, disque 30 Go**, avec
observabilité conservée ; **github-runners = e2-standard-2, disque 30 Go, 0–2**.
Le e2-small initial est insuffisant pour le rollout DNS. Le CPU reste contraint
sur e2-medium : contrôler au minimum **921m et 1 542,13Mi allocatables**, puis
recalculer selon les manifests réellement présents. Ne pas superposer les rollouts.

**PROD est actuellement supprimé**, avec states foundation/GKE/runners vides.
Les étapes de migration ne s'y appliquent pas en l'état. Aucune reconstruction
n'est incluse dans cette procédure ; voir les contrôles PROD en fin de document.

## 0. Préparer et vérifier DEV

Coordonner avec l'équipe et arrêter l'arrivée de nouveaux jobs pendant la bascule.
Conserver l'ancien pool à min=1 jusqu'à validation de la capacité et d'ARC.
Les commandes suivantes n'activent aucun workflow de déploiement.

```powershell
$ErrorActionPreference = 'Stop'
Set-Location 'C:\Users\louis\Documents\GitHub\masterpoulet-serverless-pixelwar'
$tfEnv = 'dev'
$gcpProject = 'masterpoulet-dev'
$gkeZone = 'europe-west1-b'
$gkeCluster = 'masterpoulet-dev-gke'
$stateBucket = 'masterpoulet_bucket'
$kubeContext = "gke_${gcpProject}_${gkeZone}_${gkeCluster}"
$migrationDir = Join-Path $PWD "tmp/migration-$tfEnv"
New-Item -ItemType Directory -Force -Path $migrationDir | Out-Null
$env:KUBECONFIG = Join-Path $migrationDir 'kubeconfig'
$gkeData = Join-Path $migrationDir 'gke'
$runnersData = Join-Path $migrationDir 'runners'
$runnersArgs = @("-var-file=$tfEnv.tfvars", "-var=kubeconfig_path=$env:KUBECONFIG")
gcloud.cmd auth list
gcloud.cmd container clusters describe $gkeCluster "--zone=$gkeZone" "--project=$gcpProject" '--format=yaml(name,location,status,nodePools.name)'
if ($LASTEXITCODE -ne 0) { throw 'Cluster absent ou inaccessible : arrêter.' }
gcloud.cmd container clusters get-credentials $gkeCluster "--zone=$gkeZone" "--project=$gcpProject" --dns-endpoint
if ($LASTEXITCODE -ne 0) { throw 'Connexion Kubernetes échouée.' }
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
if ($LASTEXITCODE -ne 0) { throw 'Authentification Terraform échouée.' }

$env:TF_DATA_DIR = $gkeData
terraform '-chdir=infra/gke' init -reconfigure -input=false -lockfile=readonly "-backend-config=backends/$tfEnv.hcl"
if ($LASTEXITCODE -ne 0) { throw 'Init GKE échoué.' }
$backend = Get-Content (Join-Path $env:TF_DATA_DIR 'terraform.tfstate') -Raw | ConvertFrom-Json
if ($backend.backend.type -ne 'gcs' -or $backend.backend.config.bucket -ne $stateBucket -or $backend.backend.config.prefix -ne "gke/$tfEnv") { throw 'Mauvais backend GKE.' }
$workspace = terraform '-chdir=infra/gke' workspace show
if ($LASTEXITCODE -ne 0 -or $workspace -ne 'default') { throw 'Workspace default requis.' }
terraform '-chdir=infra/gke' state list
terraform '-chdir=infra/gke' validate
if ($LASTEXITCODE -ne 0) { throw 'GKE invalide.' }

$env:TF_DATA_DIR = $runnersData
terraform '-chdir=infra/runners' init -reconfigure -input=false -lockfile=readonly "-backend-config=backends/$tfEnv.hcl"
if ($LASTEXITCODE -ne 0) { throw 'Init runners échoué.' }
$backend = Get-Content (Join-Path $env:TF_DATA_DIR 'terraform.tfstate') -Raw | ConvertFrom-Json
if ($backend.backend.type -ne 'gcs' -or $backend.backend.config.bucket -ne $stateBucket -or $backend.backend.config.prefix -ne "runners/$tfEnv") { throw 'Mauvais backend runners.' }
$workspace = terraform '-chdir=infra/runners' workspace show
if ($LASTEXITCODE -ne 0 -or $workspace -ne 'default') { throw 'Workspace default requis.' }
terraform '-chdir=infra/runners' state list
terraform '-chdir=infra/runners' validate
if ($LASTEXITCODE -ne 0) { throw 'Runners invalides.' }
kubectl "--context=$kubeContext" get pv,pvc,volumeattachments -A
if ($LASTEXITCODE -ne 0) { throw 'Audit stockage impossible.' }
kubectl "--context=$kubeContext" get pods -A -o wide
```

Les PV/PVC/VolumeAttachments doivent rester vides et aucun workload NFS/CSI ne
doit être apparu. Confirmer les trois releases `arc`, `arc-metrics` et le scale set.
Conserver hors Git la politique DNS d'origine pour un rollback exact :

```powershell
$dnsMap = kubectl "--context=$kubeContext" -n kube-system get configmap kube-dns-autoscaler -o json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $dnsMap.data.linear) { throw 'Sauvegarde DNS impossible.' }
$dnsBackup = Join-Path $migrationDir 'dns-before.tfvars.json'
@{ dns_autoscaler_linear_override = $dnsMap.data.linear } | ConvertTo-Json | Set-Content -Encoding ascii -LiteralPath $dnsBackup
```

## 1. Optimiser les addons sur le pool existant

```powershell
$env:TF_DATA_DIR = $gkeData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/gke' plan -input=false -lock-timeout=60s "-var-file=$tfEnv.tfvars" '-target=google_container_cluster.gke' "-out=$migrationDir/addons.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan addons échoué.' }
terraform '-chdir=infra/gke' show "$migrationDir/addons.tfplan"
# Lire le plan : seuls Filestore CSI, PD CSI et NodeLocal DNS sont désactivés.
# Observabilité conservée ; aucun remplacement du cluster ou changement du réseau.
terraform '-chdir=infra/gke' apply "$migrationDir/addons.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Apply incomplet : inspecter et replanifier.' }
kubectl "--context=$kubeContext" get nodes -o wide
kubectl "--context=$kubeContext" get pods -A -o wide
```

Dans GCP : cluster RUNNING, même identité, pool github-runners encore à 1–2.
Attendre la rotation éventuelle des VM et la disparition des pods CSI/cache DNS.
Une rotation des VM NodeLocal DNS n'est pas un remplacement du cluster.
Vérifier DNS et ARC sur l'ancien pool avant de continuer.

## 2. Régler DNS

```powershell
$env:TF_DATA_DIR = $runnersData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/runners' plan -input=false -lock-timeout=60s @runnersArgs '-target=kubernetes_config_map_v1_data.dns_autoscaler' "-out=$migrationDir/dns.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan DNS échoué.' }
terraform '-chdir=infra/runners' show "$migrationDir/dns.tfplan"
# Lire le plan : adoption de linear dans le ConfigMap existant uniquement.
terraform '-chdir=infra/runners' apply "$migrationDir/dns.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Apply DNS incomplet.' }
kubectl "--context=$kubeContext" -n kube-system get configmap kube-dns-autoscaler -o yaml
kubectl "--context=$kubeContext" -n kube-system rollout status deployment/kube-dns --timeout=300s
```

Contrôler min=max=1, preventSinglePointFailure=false et une réplique DNS Ready.
Le Service DNS et son autoscaler restent présents ; aucun ConfigMap n'est remplacé.

## 3–4. Créer system et contrôler la capacité

```powershell
$env:TF_DATA_DIR = $gkeData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/gke' plan -input=false -lock-timeout=60s "-var-file=$tfEnv.tfvars" '-target=google_container_node_pool.system' "-out=$migrationDir/system.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan system échoué.' }
terraform '-chdir=infra/gke' show "$migrationDir/system.tfplan"
# Lire le plan : création de system e2-medium, ancien pool conservé.
terraform '-chdir=infra/gke' apply "$migrationDir/system.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Apply system incomplet.' }
kubectl "--context=$kubeContext" wait --for=condition=Ready nodes -l workload=system --timeout=600s
kubectl "--context=$kubeContext" describe nodes -l workload=system
kubectl "--context=$kubeContext" get pods -A -o wide
kubectl "--context=$kubeContext" top nodes
```

**Point d'arrêt obligatoire** : vérifier la capacité pour **tous** les pods
permanents déplacés depuis l'ancien pool, leurs init sidecars et le plus grand
surge, pas seulement les pods déjà sur system. Au snapshot du 4 décembre :
811m/1 427,13Mi stables, 921m/1 542,13Mi pendant le rollout DNS. La marge CPU
nominale n'est que 19m. Si les manifests ou Allocatable ne permettent pas ce
budget, conserver github-runners à min=1 et ne pas déplacer ARC ni poser le taint.
Un e2-standard-2 système est une alternative à faire approuver ; ne pas réduire
les requests des agents GKE. Vérifier MemoryPressure, DiskPressure, OOM et Pending.

## 5. Déplacer ARC sur system

```powershell
$env:TF_DATA_DIR = $runnersData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/runners' plan -input=false -lock-timeout=60s @runnersArgs "-out=$migrationDir/arc.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan ARC échoué.' }
terraform '-chdir=infra/runners' show "$migrationDir/arc.tfplan"
# Lire le plan : deux updates Helm ; arc-metrics conservée ; aucune suppression.
terraform '-chdir=infra/runners' apply "$migrationDir/arc.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Apply ARC incomplet.' }
kubectl "--context=$kubeContext" -n arc-systems rollout status deployment/arc-gha-rs-controller --timeout=300s
kubectl "--context=$kubeContext" -n arc-systems get pods -o wide
kubectl "--context=$kubeContext" -n arc-systems get podmonitoring
```

Controller **et listener Ready sur system** requis. Aucun job pendant cette
phase : les futurs runners attendent encore le label worker de l'étape suivante.
Vérifier les métriques et la santé DNS avant toute baisse du minimum workers.

## 6. Configurer github-runners à 0–2

```powershell
$env:TF_DATA_DIR = $gkeData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/gke' plan -input=false -lock-timeout=60s "-var-file=$tfEnv.tfvars" "-out=$migrationDir/workers.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan workers échoué.' }
terraform '-chdir=infra/gke' show "$migrationDir/workers.tfplan"
# Lire le plan : seulement adaptation workers ; system/cluster conservés.
terraform '-chdir=infra/gke' apply "$migrationDir/workers.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Apply workers incomplet.' }
kubectl "--context=$kubeContext" get nodes -L workload,cloud.google.com/gke-nodepool
kubectl "--context=$kubeContext" get pods -A -o wide
gcloud.cmd container node-pools describe github-runners "--cluster=$gkeCluster" "--zone=$gkeZone" "--project=$gcpProject" '--format=yaml(autoscaling,config.labels,config.taints)'
```

Dans GCP : exactement deux pools ; system fixe sans autoscaling ; workers total
min=0/max=2. NoSchedule n'évince pas immédiatement les pods existants. Vérifier
le déplacement des pods permanents et attendre le délai normal de l'autoscaler.
Ne pas supprimer manuellement un pool pour accélérer la descente.

## 7–9. Recette réelle, retour à zéro et convergence

Après retour initial à zéro, déclencher un job puis deux. Ces commandes sont
réservées à l'opérateur après déploiement ; elles n'ont pas été exécutées ici.

```powershell
gh workflow run arc-smoke-test.yml --ref feat/terraform-gke-node-pools-optimization -f runner=masterpoulet-dev-gke -f parallel=false
gh run list --workflow=arc-smoke-test.yml --branch=feat/terraform-gke-node-pools-optimization --limit=5
# Renseigner l'identifiant affiché, puis attendre son succès.
$smokeRunId = Read-Host 'Run ID du test simple'
gh run watch $smokeRunId --exit-status
if ($LASTEXITCODE -ne 0) { throw 'Smoke test échoué.' }
gh workflow run arc-smoke-test.yml --ref feat/terraform-gke-node-pools-optimization -f runner=masterpoulet-dev-gke -f parallel=true
gh run list --workflow=arc-smoke-test.yml --branch=feat/terraform-gke-node-pools-optimization --limit=5
$smokeRunId = Read-Host 'Run ID des deux jobs'
gh run watch $smokeRunId --exit-status
if ($LASTEXITCODE -ne 0) { throw 'Tests concurrents échoués.' }
kubectl "--context=$kubeContext" get nodes -L workload
kubectl "--context=$kubeContext" get pods -A -o wide
kubectl "--context=$kubeContext" get events -A --sort-by=.lastTimestamp
kubectl "--context=$kubeContext" top nodes
kubectl "--context=$kubeContext" -n kube-system get deployment kube-dns

$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
$env:TF_DATA_DIR = $gkeData
terraform '-chdir=infra/gke' plan -input=false -lock-timeout=60s "-var-file=$tfEnv.tfvars" -detailed-exitcode
if ($LASTEXITCODE -ne 0) { throw 'GKE non convergé ou erreur : examiner le plan.' }
$env:TF_DATA_DIR = $runnersData
terraform '-chdir=infra/runners' plan -input=false -lock-timeout=60s @runnersArgs -detailed-exitcode
if ($LASTEXITCODE -ne 0) { throw 'Runners non convergés ou erreur : examiner le plan.' }
```

Vérifier dans GCP et GitHub : création du worker depuis zéro ; runners seulement
sur github-runners ; succès Linux/GitHub/GHCR ; suppression des runners ; retour
à zéro worker ; nouveau job réussi après zéro. Deux runners peuvent tenir sur
une seule VM : le [test de capacité](../runners/README.md#recette-après-déploiement)
sert à provoquer un second worker si nécessaire. DNS doit garder une réplique
Ready avec 0/1/2 workers. Contrôler les rollouts un à un et plusieurs heures sans
jobs, sans OOM/évictions/pression. Un test Terraform mocké ne valide pas ces points.

## 10. PROD — lecture seule tant que les ressources sont absentes

```powershell
$prodData = Join-Path $PWD 'tmp/migration-prod/foundation'
$env:TF_DATA_DIR = $prodData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
gcloud.cmd container clusters list --project=masterpoulet-prod
gcloud.cmd compute networks list --project=masterpoulet-prod
gcloud.cmd compute routers list --project=masterpoulet-prod
terraform '-chdir=infra/foundation' init -reconfigure -input=false -lockfile=readonly '-backend-config=backends/prod.hcl'
if ($LASTEXITCODE -ne 0) { throw 'Init foundation PROD échoué.' }
$backend = Get-Content (Join-Path $env:TF_DATA_DIR 'terraform.tfstate') -Raw | ConvertFrom-Json
if ($backend.backend.config.bucket -ne 'masterpoulet_prod_bucket' -or $backend.backend.config.prefix -ne 'foundation/prod') { throw 'Mauvais backend PROD.' }
$workspace = terraform '-chdir=infra/foundation' workspace show
if ($LASTEXITCODE -ne 0 -or $workspace -ne 'default') { throw 'Workspace PROD inattendu.' }
terraform '-chdir=infra/foundation' plan -input=false -lock-timeout=60s '-var-file=prod.tfvars' '-out=prod-review.tfplan'
if ($LASTEXITCODE -ne 0) { throw 'Plan foundation PROD échoué.' }
terraform '-chdir=infra/foundation' show prod-review.tfplan
# ARRÊT : 5 créations au 4 décembre, reconstruction à coordonner avec l'équipe.
```

Lorsque l'équipe aura décidé et réalisé la remise en service de PROD, produire
de nouveaux plans foundation/GKE/runners contre ses states ; vérifier Router/NAT,
routes, IAM et sortie GitHub/GHCR. Ne pas restaurer d'ancien state pour recréer
des objets supprimés. Si PROD est rétabli avec l'ancien pool unique, reprendre
les étapes 0–9 avec **prod / masterpoulet-prod / europe-west3-b /
masterpoulet-prod-gke / masterpoulet_prod_bucket**, en recalculant tous les chemins,
le contexte et les arguments depuis l'étape 0. Si PROD est recréé directement
avec deux pools, préparer une procédure d'installation neuve ARC/Secret séparée.
Ne pas fabriquer de plan GKE valide en remplaçant ses data sources manquantes
par des valeurs fictives, ni appliquer bootstrap/WIF pour cette optimisation.

## Rollback sans recréer le cluster

Arrêter les nouveaux jobs. Conserver system et l'observabilité pendant le retour
à l'ancien placement. Avec les variables DEV de l'étape 0 (ou leur cible PROD
explicitement revalidée), créer des tfvars de rollback locaux, hors Git :

```powershell
$rollbackWorkers = Join-Path $migrationDir 'rollback-workers.tfvars.json'
@{ node_autoscaling = @{ min = 1; max = 2 }; worker_node_taints = @(); worker_node_labels = @{ workload = 'github-runners' } } | ConvertTo-Json -Depth 6 | Set-Content -Encoding ascii -LiteralPath $rollbackWorkers
$env:TF_DATA_DIR = $gkeData
$env:GOOGLE_OAUTH_ACCESS_TOKEN = gcloud.cmd auth print-access-token
terraform '-chdir=infra/gke' plan -input=false -lock-timeout=60s "-var-file=$tfEnv.tfvars" "-var-file=$rollbackWorkers" "-out=$migrationDir/rollback-workers.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan rollback workers échoué.' }
terraform '-chdir=infra/gke' show "$migrationDir/rollback-workers.tfplan"
# Après revue : aucun cluster/system/observabilité supprimé.
terraform '-chdir=infra/gke' apply "$migrationDir/rollback-workers.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Rollback workers incomplet.' }
kubectl "--context=$kubeContext" wait --for=condition=Ready nodes -l cloud.google.com/gke-nodepool=github-runners --timeout=600s

$rollbackArc = Join-Path $migrationDir 'rollback-arc.tfvars.json'
@{ system_node_selector = @{ 'cloud.google.com/gke-nodepool' = 'github-runners' }; worker_node_selector = @{} } | ConvertTo-Json -Depth 6 | Set-Content -Encoding ascii -LiteralPath $rollbackArc
$env:TF_DATA_DIR = $runnersData
terraform '-chdir=infra/runners' plan -input=false -lock-timeout=60s @runnersArgs "-var-file=$rollbackArc" "-out=$migrationDir/rollback-arc.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan rollback ARC échoué.' }
terraform '-chdir=infra/runners' show "$migrationDir/rollback-arc.tfplan"
terraform '-chdir=infra/runners' apply "$migrationDir/rollback-arc.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Rollback ARC incomplet.' }
kubectl "--context=$kubeContext" -n arc-systems get pods -o wide
```

Valider ARC et un job sur l'ancien pool. Reporter les surcharges dans une branche
de correction avant les prochains plans ordinaires ; ne pas supprimer system
pendant ce retour. Si le rollback concerne aussi DNS, restaurer la clé capturée :

```powershell
$env:TF_DATA_DIR = $runnersData
terraform '-chdir=infra/runners' plan -input=false -lock-timeout=60s @runnersArgs "-var-file=$dnsBackup" '-target=kubernetes_config_map_v1_data.dns_autoscaler' "-out=$migrationDir/rollback-dns.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Plan rollback DNS échoué.' }
terraform '-chdir=infra/runners' show "$migrationDir/rollback-dns.tfplan"
terraform '-chdir=infra/runners' apply "$migrationDir/rollback-dns.tfplan"
if ($LASTEXITCODE -ne 0) { throw 'Rollback DNS incomplet.' }
kubectl "--context=$kubeContext" -n kube-system get configmap kube-dns-autoscaler -o yaml
```

Pour réactiver les addons, modifier leurs trois `enabled` à true dans une
branche de rollback puis préparer un plan ciblé cluster avec le backend GKE
correct. Relire/appliquer ce nouveau plan et attendre sa rotation ; conserver
les trois releases ARC et tous les paramètres d'observabilité. Ne jamais retirer
`prevent_destroy`, restaurer un vieux state ou appliquer directement un ancien
commit qui pourrait supprimer system. Replanifier sans ciblage et conserver les
surcharges de rollback tant qu'elles sont voulues.
