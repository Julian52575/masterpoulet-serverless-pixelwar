# DEV : prochaines étapes Terraform natives

[État, coûts et qualification](CLOUD-DNS-VALIDATION.md). Les pools, addons et ARC
sont déjà déployés : ne pas les recréer. Aucun apply exécuté par l'agent.
PROD reste supprimé et ne doit pas être redéployé ici.

## Backends DEV

Depuis la racine, avec ADC et kubeconfig DEV valides :

```powershell
Remove-Item Env:TF_DATA_DIR -ErrorAction SilentlyContinue
terraform -chdir=infra/gke init -reconfigure -backend-config=backends/dev.hcl
terraform -chdir=infra/runners init -reconfigure -backend-config=backends/dev.hcl
```

Vérifier workspace default, bucket masterpoulet_bucket, préfixes gke/dev et
runners/dev ; arrêter à toute erreur. Les providers ciblent le contexte DEV.
Ne jamais appliquer un ancien fichier de plan si le nouveau plan a échoué.

## 1. Provider Cloud DNS, ancien DNS maintenu

```powershell
terraform -chdir=infra/gke plan -var-file=dev.tfvars -target=google_container_cluster.gke -out=dns.tfplan
if ($LASTEXITCODE) { throw 'Plan DNS échoué' }
terraform -chdir=infra/gke show dns.tfplan
terraform -chdir=infra/gke apply dns.tfplan
```

Relire avant apply : update du cluster existant et API DNS uniquement. Aucun
remplacement de cluster, réseau ou pool. Les zones sont créées par GKE.

## 2. Migration des nœuds, séquentielle

Une mise à niveau vers la même version ne migre pas le DNS. Choisir une version
plus récente compatible avec le control plane/canal REGULAR. Si aucune version
compatible n'est disponible, attendre ; ne pas forcer de remplacement de pool.
Arrêter les jobs, garder un worker et migrer system puis workers :

```powershell
gcloud.cmd container get-server-config --zone=europe-west1-b --project=masterpoulet-dev
$v = Read-Host 'Version de nœud plus récente compatible'
terraform -chdir=infra/gke plan -var-file=dev.tfvars "-var=node_version=$v" '-var=node_autoscaling={min=1,max=3}' -target=google_container_node_pool.system -out=system.tfplan
if ($LASTEXITCODE) { throw 'Plan system échoué' }
terraform -chdir=infra/gke show system.tfplan
terraform -chdir=infra/gke apply system.tfplan
```

Attendre Small Ready, ARC Ready et résolution DNS avant de continuer. Sa
rotation peut interrompre ARC. Aucun troisième pool n'est nécessaire.

```powershell
terraform -chdir=infra/gke plan -var-file=dev.tfvars "-var=node_version=$v" '-var=node_autoscaling={min=1,max=3}' -target=google_container_node_pool.runners -out=workers.tfplan
if ($LASTEXITCODE) { throw 'Plan workers échoué' }
terraform -chdir=infra/gke show workers.tfplan
terraform -chdir=infra/gke apply workers.tfplan
```

Vérifier Cloud DNS sur chaque nœud, puis sur un nouveau worker : resolv.conf
doit utiliser le DNS metadata attendu (169.254.169.254 sans NodeLocal), résolution
de kubernetes.default.svc.cluster.local, GitHub/GHCR et HTTPS. Une option dans
le cluster seul ne prouve pas cette migration. Garder les deux pods DNS jusque-là.

## 3. Retirer le DNS historique après vérification

```powershell
terraform -chdir=infra/runners plan -var-file=dev.tfvars -var=cloud_dns_nodes_verified=true -var=retire_kube_dns=true -out=runners.tfplan
if ($LASTEXITCODE) { throw 'Plan runners échoué' }
terraform -chdir=infra/runners show runners.tfplan
terraform -chdir=infra/runners apply runners.tfplan
```

Ces deux confirmations concernent le DNS, pas la capacité du Small. Seul
spec.replicas est adopté sur les Deployments gérés, sans patch de resources.
Conserver ces valeurs dans les prochains plans runners tant que le retrait est
voulu, ou les inscrire dans dev.tfvars après revue ; les défauts restaurent 1.

## 4. Capacité : arrêt avant le zéro

Avec les mesures actuelles, Event Exporter doit encore rejoindre Small et son
rollout dépasse même après Cloud DNS l'allocatable réel de 11,78Mi. La protection
e2_small_capacity_verified=false reste donc active. Garder workers min=1 ;
ne pas réduire artificiellement les requests ni poser safe-to-evict sur les agents.

Après une NOUVELLE qualification documentée seulement : tous les pods permanents
sur Small, marge repos/rollouts, trois jobs, restart ARC, OOM/Pending/évictions,
MemoryPressure, throttling, retour à zéro puis réveil. Les anciens tests simples
et parallèles sont acquis ; ils ne prouvent pas ces nouveaux scénarios.

```powershell
terraform -chdir=infra/gke plan -var-file=dev.tfvars -var=e2_small_capacity_verified=true -out=zero.tfplan
if ($LASTEXITCODE) { throw 'Plan zéro échoué' }
terraform -chdir=infra/gke show zero.tfplan
terraform -chdir=infra/gke apply zero.tfplan
terraform -chdir=infra/gke plan -var-file=dev.tfvars -var=e2_small_capacity_verified=true
```

Ne pas exécuter ce bloc avec le budget actuel. Reporter alors seulement la
certification dans les tfvars de l'environnement qualifié et retirer le profil
Medium temporaire dans un commit revu. Aucune suppression anticipée ici.

## Rollback

Restaurer les répliques avant toute migration inverse du DNS des nœuds :

```powershell
terraform -chdir=infra/runners plan -var-file=dev.tfvars -var=retire_kube_dns=false -out=restore.tfplan
if ($LASTEXITCODE) { throw 'Plan restauration échoué' }
terraform -chdir=infra/runners show restore.tfplan
terraform -chdir=infra/runners apply restore.tfplan
```

Pour revenir à kube-dns comme provider : modifier dns_config.cluster_dns vers
KUBE_DNS dans une branche de rollback, plan ciblé cluster puis migration des
nœuds avec une version compatible. Ne pas restaurer un ancien state ou appliquer
un ancien commit. Garder les deux pools et l'observabilité.

Destruction ultérieure : Terraform natif plan -destroy, revue puis apply du
plan ; ordre runners → GKE → foundation, buckets conservés. Les champs DNS
adoptés portent prevent_destroy : rétablir les répliques puis revoir explicitement
leur cycle de vie avant un retrait de la stack. Ne pas contourner cette
protection pendant une migration. Aucun destroy n'a été exécuté ici.
