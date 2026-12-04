# GKE — pools système et workers DEV/PROD

> État actuel DEV et préparation Cloud DNS/0–3 : [rapport](CLOUD-DNS-VALIDATION.md).

Les conclusions antérieures ci-dessous sont historiques ; les étapes déjà appliquées ne sont pas à recommencer.

[Guide et coûts](../README.md) · [Recette ARC](../runners/README.md)

## Architecture finalisée le 4 décembre 2026

**[Rapport actuel, plans et budget](E2-SMALL-VALIDATION.md) ·
[Commandes PowerShell, points d'arrêt et rollback](MIGRATION.md)**

La cible redevient **e2-small**, mais elle reste **non homologuée** et le
scale-to-zero est bloqué par une précondition tant que
e2_small_capacity_verified=false. Le listener est ajusté à 10m/32Mi d'après
sept jours de mesures et arc-metrics passe à 60s après accord explicite.
Budget kube-dns actuel : 796m/1 395,13Mi au repos, 906m/1 510,13Mi pendant
le rollout DNS ; ce dernier dépasse le plafond RAM e2-small. Le profil de
secours [e2-medium](profiles/e2-medium.tfvars) conserve le chemin dd4b920.
Les [coûts complets](COSTS-2026-12-04.md) dépassent 20 USD/mois pour les deux
VM seules. Aucune observabilité ni fonctionnalité réseau n'est supprimée.

| Paramètre | DEV | PROD |
| --- | --- | --- |
| Projet / cluster cible | masterpoulet-dev / masterpoulet-dev-gke | masterpoulet-prod / masterpoulet-prod-gke |
| Région / zone | europe-west1 / europe-west1-b | europe-west3 / europe-west3-b |
| Backend, workspace default | masterpoulet_bucket / gke/dev | masterpoulet_prod_bucket / gke/prod |
| system cible | 1 e2-small fixe, sans autoscaling ; validation bloquée | identique |
| github-runners cible | e2-standard-2, total min=0/max=2 | identique |
| Disques | 30 Go pd-standard sur chaque nœud | identique |
| deletion_protection | false | true |
| Réel au 4 décembre | ancien pool github-runners seul, 1–2 ; 21 pods | cluster et VPC supprimés ; states vides |

Le nom github-runners et l'adresse google_container_node_pool.runners sont
conservés. System porte workload=system ; workers workload=worker et
workload=worker:NoSchedule. Controller/listener sélectionnent system ; les
runners sélectionnent worker ET le pool github-runners et tolèrent son taint.
Les DaemonSets réseau/métriques indispensables restent présents sur chaque nœud.
Workers : initial_node_count=0, sans node_count, bornes totales 0–2 ; seul
initial_node_count est ignoré pour laisser l'autoscaler agir. System :
node_count=1, aucun bloc autoscaling. Aucun troisième pool n'est ajouté.

Nœuds privés, GKE_METADATA, Workload Identity, SA et IAM, Secure Boot,
COS_CONTAINERD, Dataplane V2, endpoint DNS authentifié et IP endpoints désactivés
sont conservés. Les upgrades max_surge=0/max_unavailable=1 interrompent brièvement
ARC sur le seul system. Les logs WORKLOADS, Managed Prometheus, kube-state-metrics
et les PodMonitoring ARC déployés depuis la branche de l'équipe sont préservés.
Les CSI restent désactivés dans la cible après confirmation de l'absence de
PV/PVC/VolumeAttachment/NFS en DEV. NodeLocal DNS est retiré ; kube-dns reste actif.

La migration DEV ne recrée pas le cluster. **PROD est bloqué** : ses dépendances
ont été supprimées le 4 décembre avant cette session. Refaire des plans après
décision de remise en service ; ne pas appliquer un ancien plan ni restaurer
un ancien state. Aucun apply ou destroy n'a été exécuté pour cette finalisation.

## Audit individuel et budget e2-small

**Historique du 20 novembre** : les mesures, limites et décisions ci-dessous
décrivent les 18 pods d'alors. Les trois nouveaux pods d'observabilité rendent
cette ancienne conclusion e2-small obsolète. La cible actuelle e2-small reste bloquée ; le secours est e2-medium.
Consulter le rapport détaillé actuel ci-dessus pour les ressources ARC.
Les budgets, plans et conditions e2-small qui suivent sont conservés comme
trace d'audit, et ne constituent plus une instruction de déploiement.

L'audit du 20 novembre combine les manifests des deux clusters, metrics-server,
des maxima par conteneur sur une requête historique de sept jours et les pointes
simultanées sur 48 h stables. Les maxima historiques incluent les données
disponibles de plusieurs incarnations de pods, pas sept jours complets de charge.
Les deux clusters présentent les mêmes requests. Les valeurs DEV/PROD ci-dessous
proviennent d'une même collecte ; elles ne sont pas extrapolées entre projets.

Le calcul inclut les sidecars natifs initContainers/restartPolicy=Always :
cni-writer (5m/30Mi) et install-cni (1m/5Mi). Un init container terminé n'est pas
additionné à l'état stable ; son pic de scheduling doit aussi être vérifié.
Ici les requests des init containers classiques restent sous celles du pod actif.

| Pod ou préfixe | Requests actuelles CPU/RAM | CPU mesuré mCPU DEV/PROD | RAM mesurée MiB DEV/PROD | Somme des maxima RAM MiB DEV/PROD | Décision |
| --- | --- | --- | --- | --- | --- |
| ARC controller | 100m / 128.00Mi | 1.26/1.48 | 21.16/25.11 | 22.05/30.43 | 64Mi / 50m, limites conservées |
| ARC listener | 100m / 128.00Mi | 0.16/0.24 | 7.96/5.27 | 14.46/16.19 | 64Mi / 50m, limites conservées |
| anetd | 205m / 230.00Mi | 50.21/50.00 | 461.91/364.76 | 663.80/673.26 | conserver sans réduction |
| antrea autoscaler | 10m / 0.00Mi | 0.22/0.26 | 9.86/9.70 | 18.76/18.54 | conserver sans réduction |
| event-exporter | 3m / 100.00Mi | 0.15/0.43 | 40.34/32.89 | 49.21/60.87 | conserver sans réduction |
| Filestore lock controller | 10m / 40.00Mi | 0.84/1.09 | 29.10/32.31 | 38.28/41.22 | retirer (inutilisé) |
| Filestore node | 25m / 160.00Mi | 1.11/0.13 | 35.25/34.62 | 40.95/41.61 | retirer (inutilisé) |
| fluentbit | 105m / 230.00Mi | 12.03/13.04 | 93.98/82.61 | 151.80/161.34 | conserver sans réduction |
| metadata server | 100m / 100.00Mi | 1.11/0.42 | 24.61/26.33 | 30.23/29.29 | conserver sans réduction |
| metrics agent | 21m / 145.00Mi | 8.84/7.43 | 132.73/116.18 | 218.55/226.32 | conserver sans réduction |
| konnectivity | 15m / 60.00Mi | 7.45/5.87 | 34.88/32.50 | 42.78/42.72 | conserver sans réduction |
| konnectivity autoscaler | 10m / 9.54Mi | 0.25/0.24 | 11.24/9.39 | 18.59/18.12 | conserver sans réduction |
| kube-dns | 110m / 115.00Mi | 2.13/2.04 | 39.68/36.73 | 49.62/48.77 | conserver sans réduction |
| kube-dns autoscaler | 20m / 10.00Mi | 0.28/0.34 | 10.82/9.64 | 18.22/19.88 | conserver sans réduction |
| metrics-server | 43m / 55.00Mi | 3.30/2.86 | 20.76/23.60 | 26.13/35.49 | conserver sans réduction |
| netd | 8m / 65.00Mi | 0.70/0.10 | 85.99/63.91 | 169.80/171.96 | conserver sans réduction |
| NodeLocal DNSCache | 30m / 50.00Mi | 3.19/2.24 | 35.66/33.86 | 40.25/39.49 | retirer (cache facultatif) |
| PD CSI | 15m / 50.00Mi | 0.34/0.87 | 29.72/29.76 | 32.89/34.53 | retirer (inutilisé) |

La colonne maxima additionne les maxima mémoire évictable et non évictable
de chaque conteneur, sidecars natifs compris. C'est une borne conservatrice
par pod, pas une pointe simultanée de tous les pods. Elle ne doit pas être
sommée pour prédire la mémoire du nœud.

| Pod ou préfixe | Limites CPU/RAM par conteneur, identiques sur DEV/PROD |
| --- | --- |
| ARC controller | manager: 500m/256Mi |
| ARC listener | listener: 500m/256Mi |
| anetd | cilium-agent: sans/sans; cilium-agent-metrics-collector: 1/65Mi; cni-writer: sans/sans |
| antrea autoscaler | autoscaler: sans/sans |
| event-exporter | event-exporter: sans/sans; prometheus-to-sd-exporter: sans/sans |
| Filestore lock controller | filestore-lock-release-controller: 1/800Mi; filestorecsi-lockrelease-metrics-collector: 1/65Mi |
| Filestore node | gcp-filestore-driver: sans/sans; csi-driver-registrar: sans/sans; nfs-services: sans/sans; filestorecsi-metrics-collector: 1/65Mi |
| fluentbit | metadata-server-sidecar: sans/sans; fluentbit: sans/400Mi; fluentbit-metrics-collector: 1/65Mi |
| metadata server | gke-metadata-server: sans/200Mi |
| metrics agent | autoscaling-metrics-exporter: sans/50Mi; core-metrics-exporter: sans/50Mi; prometheus-metrics-collector: 1/80Mi |
| konnectivity | konnectivity-agent: sans/125Mi; konnectivity-agent-metrics-collector: 1/30Mi |
| konnectivity autoscaler | autoscaler: sans/sans |
| kube-dns | kubedns: sans/210Mi; kubedns-metrics-collector: 1/45Mi |
| kube-dns autoscaler | autoscaler: sans/sans |
| metrics-server | metrics-server: 43m/55Mi |
| netd | netd: sans/sans; netd-metrics-collector: 1/65Mi; install-cni: sans/sans |
| NodeLocal DNSCache | node-cache: sans/sans; nodelocaldns-metrics-collector: 1/65Mi |
| PD CSI | gce-pd-driver: sans/450Mi; pdcsi-metrics-collector: 1/30Mi; csi-driver-registrar: sans/50Mi |

« sans » signifie qu'aucune limite n'est déclarée pour cette ressource.
Certains agents gérés consomment plus que leur request ou n'ont pas de limite :
les requests ne sont pas un plafond physique. Aucun de ces agents n'est patché.

### Composants obligatoires et facultatifs

- Conserver anetd/antrea/netd : Dataplane V2, CNI, contrôleurs réseau ; ne pas
  réduire leurs requests. Les variantes anetd-xs/s observées ciblent la famille
  ek et ne s'appliquent pas aux E2 ; aucune économie fictive n'est comptée.
- Conserver metadata server et Workload Identity, konnectivity et son autoscaler,
  kube-dns, son autoscaler et metrics-server : identité, API, DNS et métriques.
- Conserver fluentbit, event-exporter et les agents de métriques système pour
  les diagnostics, la sécurité opérationnelle et l'observabilité pédagogique.
  SYSTEM_COMPONENTS reste activé ; Managed Prometheus était déjà désactivé.
  Les Deployments/DaemonSets gérés avec zéro pod ne sont pas comptés comme
  mémoire consommée et ne sont pas supprimés.
- Désactiver Filestore CSI : aucun PV/PVC/VolumeAttachment ni workload NFS.
  Cela retire filestore-node et filestore-lock-release-controller, **200Mi/35m**.
- Désactiver Persistent Disk CSI : aucun volume persistant ni runner en mode
  Kubernetes avec PVC. Gain **50Mi/15m**. Les boot disks et emptyDir n'utilisent
  pas ce driver. Réactiver et revalider la capacité avant tout futur besoin PVC.
- Désactiver uniquement le cache NodeLocal DNS, **50Mi/30m**. kube-dns et son
  Service restent actifs ; aucune plage IP, route ou règle de sécurité n'est
  modifiée. Sur trois nœuds au maximum, ce cache est une optimisation facultative,
  pas le service DNS. Sa désactivation provoque une rotation GKE des nœuds :
  prévoir une interruption ARC et attendre la fin de la rotation avant bascule.
- Ajuster uniquement ARC à **50m/64Mi par processus**, avec limites **500m/256Mi**
  conservées. Les maxima historiques par processus sont au plus 30,43Mi pour
  le controller, 16,19Mi pour le listener ; tous deux sans redémarrage observé.
  Le controller garde plus de 2× ce pic en request, le listener plus de 3×.
  Les maxima CPU moyennés sur 60s sont 8,26m et 3,15m ; les 50m ne les brident
  pas. Les limites ne sont pas abaissées pour masquer un manque de mémoire.

### Éviter les répliques DNS redondantes

Le ConfigMap existant kube-dns-autoscaler contient preventSinglePointFailure=true.
Avec deux nœuds, il peut demander deux répliques DNS ; le DNS ne tolère pas le
taint workers. Deux copies sur l'unique nœud système n'apportent aucune tolérance
à sa panne et ajoutent 115Mi/110m. Le budget ne doit pas ignorer cet effet.

Le root runners gère désormais **seulement la clé linear** de ce ConfigMap
existant, via kubernetes_config_map_v1_data et le provider Kubernetes 3.5.0.
Il conserve les autres paramètres et fixe min=1, max=1,
preventSinglePointFailure=false pour le périmètre 1 système + 0–2 workers.
Il ne remplace ni ConfigMap, ni Deployment DNS, ni Service, ni autoscaler.
Le mode force=true prend explicitement la propriété de cette seule clé,
actuellement détenue par cluster-proportional-autoscaler. Ce n'est pas une
suppression ou un déverrouillage de state. prevent_destroy protège la ressource
de données ; restaurer les paramètres avant un éventuel retrait du code.

### Budget et redémarrages

| Poste | RAM demandée MiB | CPU demandé mCPU |
| --- | ---: | ---: |
| État réellement observé | 1 675,54 | 930 |
| Retrait Filestore + PD CSI | −250 | −50 |
| Retrait du cache DNS facultatif | −50 | −30 |
| Ajustement mesuré ARC | −128 | −100 |
| **État stable cible, 14 pods** | **1 247,54** | **750** |
| Rolling update controller : une copie supplémentaire | +64 | +50 |
| Rolling update DNS : une copie supplémentaire | +115 | +110 |
| **Budget pour le plus grand rollout individuel connu** | **1 362,54** | **860** |

Une e2-small offre théoriquement 1 436Mi allocatables (2GiB moins 25 % puis
100Mi d'éviction) et 940m CPU schedulables (réservation GKE E2 partagées 1060m).
Cela laisse **188,46Mi/190m au repos**, **124,46Mi pendant un rollout ARC**
et **73,46Mi/80m pendant un rollout DNS**. La RAM vue par le noyau est plus faible
que la RAM nominale : ce sont des plafonds théoriques, pas une mesure e2-small.
Son CPU soutenu est 0,5 vCPU, malgré les deux vCPU visibles au scheduler.

Sur les dernières 48h, hors CSI mais **cache DNS encore inclus**, les pointes
agrégées non évictables sont 1 041,45Mi DEV et 1 059,00Mi PROD. Les plafonds
conservateurs en ajoutant les pics évictables sont 1 189,66Mi et 1 272,59Mi
(pics de catégories non nécessairement simultanés). CPU agrégé maximal sur
60s : 155,99m DEV, 141,51m PROD. Ces mesures sont compatibles avec un petit
système ; elles ne couvrent ni deux jobs réels avec cette configuration,
ni un redémarrage complet sur e2-small.

Les DaemonSets observés utilisent maxSurge=0 et remplacent leurs pods.
Les Deployments ont généralement un surge d'une copie ; kube-dns utilise
maxSurge=10 %, maxUnavailable=0, soit une copie supplémentaire à une réplique.
Un redémarrage simple libère la place avant de repartir. Le budget réserve
le plus grand rollout individuel, mais **pas tous les rollouts simultanés** :
ARC + DNS ensemble demanderaient 1 426,54Mi et 910m, avec une marge nominale
de seulement 9,46Mi. Les opérations contrôlables doivent être séquentielles.
Les futures évolutions d'addons peuvent changer ces chiffres ; revalider après
chaque mise à jour GKE/chart.

**Faisabilité : candidat techniquement plausible avec ces optimisations,
pas encore homologué en PROD.** Avant scale-to-zero, lire Allocatable et
recalculer les requests effectives sur le nœud réel ; il doit couvrir l'état
stable plus la plus grande copie de rollout, soit au moins 1 362,54Mi/860m
si les manifests sont identiques. Vérifier DNS au repos/avec deux workers,
rollout controller, démarrage de deux runners, retour à zéro, absence d'OOM,
d'évictions et de pression mémoire/CPU. Garder l'ancien pool à min=1 tant
que ces contrôles ne passent pas. Un test Terraform ne valide pas la RAM.

Si cette marge réelle n'est pas disponible, arrêter la bascule. Ne pas
réduire les requests des agents GKE ni passer automatiquement à e2-medium.
L'alternative la moins coûteuse préservant les clusters est de garder
temporairement le pool existant 1–2 sans créer d'autre capacité permanente.
Une e2-medium coûterait environ 13,45 USD/mois DEV et 15,76 PROD de plus,
**uniquement après autorisation explicite**. Une migration Cloud DNS pourrait
retirer des pods DNS mais ajoute services facturés, migration DNS/nœuds et
risques ; elle n'est pas appliquée. Les VM Spot ne conviennent pas à ce nœud
système permanent. Supprimer logs/métriques économiserait de la RAM mais
réduirait l'observabilité ; cette option n'est pas retenue.

Sources : [réservations GKE](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes),
[E2 partagées](https://docs.cloud.google.com/compute/docs/general-purpose-machines),
[Filestore CSI](https://docs.cloud.google.com/filestore/docs/csi-driver),
[PD CSI](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/persistent-volumes/gce-pd-csi-driver),
[cache DNS et rotation des nœuds](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/nodelocal-dns-cache),
[autoscaler DNS](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/kube-dns),
[gestion de données ConfigMap](https://registry.terraform.io/providers/hashicorp/kubernetes/latest/docs/resources/config_map_v1_data).

## Plans et drift

**Historique du 20 novembre ; les plans actuels sont dans le [rapport du 4 décembre](VALIDATION-2026-12-04.md#plans-distants-finaux-et-limites).**

Plans distants analysés sans apply le 20 novembre :

| Root | DEV | PROD |
| --- | --- | --- |
| foundation | aucun changement | 2 créations : Router et NAT manquants |
| gke | 1 création system, 2 modifications cluster/workers, 0 suppression | identique |
| runners | 1 adoption de données DNS, 2 mises à jour Helm, 0 suppression | identique |

Les plans GKE modifient uniquement addons_config du cluster en place, créent
system et adaptent workers. Ils ne changent ni identité/localisation du cluster,
réseau, secondaires, IAM ou API. La rotation des VM induite par NodeLocal DNS
n'apparaît pas comme un remplacement du cluster dans Terraform.
Le code initial omettait google_project_service.container pourtant dans les
states : la déclaration avec disable_on_destroy=false est rétablie.
Les noms Helm réels masterpoulet-dev-gke / masterpoulet-prod-gke sont préservés.
DEV rétablit aussi atomic=true du controller, déjà déclaré dans le code.

Les secondaires PROD sont présentes. Aucun Router/NAT n'est retourné en PROD,
malgré des nœuds privés et une route Internet par défaut. **Bloquer les tests
runners PROD jusqu'à validation de la sortie GitHub/GHCR.** La restauration
foundation est proposée par un plan indépendant, sans changement de code
réseau dans cette branche ; son application exige une approbation explicite.
Private Google Access ne remplace pas une sortie Internet vers GitHub.

## Migration progressive — DEV puis PROD

Suivre la [procédure PowerShell actualisée](MIGRATION.md), qui centralise les
commandes et les contrôles après chaque apply : addons → DNS → system → capacité
→ ARC → workers 0–2 → smoke tests → retour à zéro → plans sans ciblage.
PROD reste en lecture seule tant que son réseau/cluster sont absents.

## Rollback sans recréer le cluster

La [procédure de rollback](MIGRATION.md#rollback-sans-recréer-le-cluster) restaure
d'abord les workers à min=1, puis ARC, en conservant system et l'observabilité.
La variable dns_autoscaler_linear_override permet de restaurer exactement
la clé linear capturée avant migration sans détruire le ConfigMap.

## Diagnostic Kubernetes

Un kubeconfig périmé retournait NotFound. Rafraîchir les credentials avec
projet/zone/cluster et --dns-endpoint. Le provider Helm utilise kubeconfig_path
et config_context ; KUBECONFIG seul ne remplace pas son config_path. Un plan
recréant des releases déjà déployées doit faire vérifier cette connexion.

### Erreur node_locations

Conserver location=var.zone sur le cluster sans node_locations à ce niveau.
Chaque pool déclare [var.zone]. Ne pas changer la localisation d'un cluster
existant pour cette optimisation.

Validation : terraform fmt -check -recursive, terraform validate et
terraform test -var-file=dev.tfvars, puis prod.tfvars. Tests mockés, sans GCP.

Résultats du 20 novembre : fmt récursif réussi, validate réussi pour bootstrap,
foundation, GKE et runners ; quatre exécutions de tests Terraform réussies
(GKE/runners × DEV/PROD), 30 tests Python foundation réussis, quatre lints et
rendus Helm réussis, manifests vérifiés par kubectl en dry-run client sur les
deux clusters, actionlint 1.7.12 réussi sur le smoke test. Les mocks exigent
Terraform >=1.7 ; les contrôles ont utilisé Terraform 1.16.6.
Le lint Helm émet l'avertissement de fusion attendu pour githubConfigSecret,
une référence string au Secret existant plutôt que la table de valeurs par défaut.
Les tests applicatifs et les scénarios réels de charge/scale-to-zero n'ont pas
été exécutés. Aucun apply, destroy ou job GitHub n'a été déclenché.

Validation actuelle : voir le [rapport du 4 décembre](VALIDATION-2026-12-04.md#vérifications), qui remplace les résultats historiques ci-dessus.
